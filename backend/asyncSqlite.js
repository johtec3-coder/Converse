import { AsyncLocalStorage } from "node:async_hooks";
import { openDatabase } from "./database.js";

export function openAsyncSqliteDatabase(databasePath) {
  const raw = openDatabase(databasePath);
  const transactionContext = new AsyncLocalStorage();
  let operationQueue = Promise.resolve();

  function withQueryLock(operation) {
    if (transactionContext.getStore()) return Promise.resolve(operation());
    const result = operationQueue.then(operation);
    operationQueue = result.catch(() => undefined);
    return result;
  }

  return {
    raw,
    prepare(text) {
      const statement = raw.prepare(text);
      return {
        get(...values) {
          return withQueryLock(() => statement.get(...values));
        },
        all(...values) {
          return withQueryLock(() => statement.all(...values));
        },
        run(...values) {
          return withQueryLock(() => statement.run(...values));
        },
      };
    },
    exec(text) {
      return withQueryLock(() => raw.exec(text));
    },
    async checkConnection() {
      await withQueryLock(() => raw.prepare("SELECT 1").get());
    },
    transaction(callback) {
      if (typeof callback !== "function") throw new TypeError("Transaction callback must be a function.");
      return async (...args) => {
        const parent = transactionContext.getStore();
        if (parent) {
          parent.savepoint += 1;
          const savepoint = `converse_nested_${parent.savepoint}`;
          raw.exec(`SAVEPOINT ${savepoint}`);
          try {
            const value = await callback(...args);
            raw.exec(`RELEASE SAVEPOINT ${savepoint}`);
            return value;
          } catch (error) {
            raw.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            raw.exec(`RELEASE SAVEPOINT ${savepoint}`);
            throw error;
          }
        }

        const previous = operationQueue;
        let release;
        const transactionLock = new Promise((resolve) => { release = resolve; });
        operationQueue = previous.then(() => transactionLock);
        await previous;
        raw.exec("BEGIN IMMEDIATE");
        try {
          const value = await transactionContext.run({ savepoint: 0 }, () => callback(...args));
          raw.exec("COMMIT");
          return value;
        } catch (error) {
          raw.exec("ROLLBACK");
          throw error;
        } finally {
          release();
        }
      };
    },
    async close() {
      await operationQueue;
      raw.close();
    },
  };
}
