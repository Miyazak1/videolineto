import { AsyncLocalStorage } from "node:async_hooks";

/** Infrastructure only. SQL is supplied by trusted repositories, never UI/Agent input. */
export class TransactionFailure extends Error {
  constructor(code, outcome, cause, rollbackError) {
    super(code, { cause });
    this.name = "TransactionFailure";
    this.code = code;
    this.outcome = outcome;
    if (rollbackError) this.rollbackError = rollbackError;
  }
}

/** A pg-compatible pool, with one checked-out client per transaction; never retries. */
export class AsyncTransactions {
  #pool;
  #scope = new AsyncLocalStorage();
  constructor(pool) {
    if (typeof pool?.connect !== "function") throw new TypeError("pool.connect required");
    this.#pool = pool;
  }

  async transaction(work) {
    if (typeof work !== "function") throw new TypeError("transaction callback required");
    if (this.#scope.getStore()?.active)
      throw new TransactionFailure("nested_transaction", "not_started");
    let client;
    try { client = await this.#pool.connect(); }
    catch (error) { throw new TransactionFailure("connection_failed", "not_started", error); }
    const scope = { active: true };
    let open = false, destroy = false, accepting = false, firstQueryError;
    const pending = new Set();
    const tx = Object.freeze({
      query: (text, values = []) => {
        if (!accepting) throw new TransactionFailure("transaction_closed", "not_started");
        // Deliberately narrow: one repository statement, no transaction/session controls.
        // This is not a SQL parser or an authorization boundary. WITH bodies must be trusted.
        if (typeof text !== "string" || text.includes(";") ||
            !/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(text) || !Array.isArray(values))
          throw new TypeError("single repository DML statement and value array required");
        let promise;
        try { promise = Promise.resolve(client.query(text, values)); }
        catch (error) { promise = Promise.reject(error); }
        pending.add(promise);
        // Observe every query, including ones a callback forgets to await or catches.
        promise.then(() => pending.delete(promise), error => {
          firstQueryError ??= error;
          pending.delete(promise);
        });
        return promise;
      },
    });
    try {
      try { await client.query("BEGIN"); open = true; }
      catch (error) {
        destroy = true;
        throw new TransactionFailure("begin_failed", "not_started", error);
      }
      let result, workError, unfinished;
      accepting = true;
      try { result = await this.#scope.run(scope, () => work(tx)); }
      catch (error) { workError = error; }
      finally {
        accepting = false;
        unfinished = pending.size > 0;
        await Promise.allSettled([...pending]);
      }
      const failure = workError ?? firstQueryError ?? (unfinished &&
        new TransactionFailure("transaction_work_unfinished", "pending"));
      if (failure) throw failure;
      try {
        const commit = await client.query("COMMIT");
        open = false;
        // PostgreSQL can answer ROLLBACK to COMMIT on an aborted transaction.
        if (commit?.command !== "COMMIT") {
          destroy = true;
          throw new TransactionFailure("commit_not_confirmed", "unknown");
        }
      } catch (error) {
        open = false;
        destroy = true;
        // A lost COMMIT reply must never be converted into permission to replay.
        if (error instanceof TransactionFailure) throw error;
        throw new TransactionFailure("commit_unknown", "unknown", error);
      }
      return result;
    } catch (error) {
      if (!open) throw error;
      try {
        const rollback = await client.query("ROLLBACK");
        if (rollback?.command !== "ROLLBACK") throw new Error("rollback not confirmed");
      } catch (rollbackError) {
        destroy = true;
        throw new TransactionFailure("rollback_failed", "unknown", error, rollbackError);
      }
      throw new TransactionFailure("transaction_rolled_back", "rolled_back", error);
    } finally {
      accepting = false;
      scope.active = false;
      client.release(destroy);
    }
  }
}
