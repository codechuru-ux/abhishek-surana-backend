import mongoose from "mongoose";

let supported;

/* Transactions need a replica set (Atlas always is one; a plain local mongod is not). */
const transactionsSupported = async () => {
  if (supported === undefined) {
    try {
      const hello = await mongoose.connection.db.admin().command({ hello: 1 });
      supported = Boolean(hello.setName || hello.msg === "isdbgrid");
    } catch {
      supported = false;
    }
  }
  return supported;
};

/*
 * Runs `work(session)` in a transaction when the database supports one, or
 * with `session = null` otherwise. `work` may be retried, so it must only
 * write to the database (no Cloudinary calls inside it).
 */
export const withTransaction = async (work) => {
  if (!(await transactionsSupported())) return work(null);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
};

/* For tests that switch between a replica set and a standalone server. */
export const resetTransactionSupport = () => {
  supported = undefined;
};
