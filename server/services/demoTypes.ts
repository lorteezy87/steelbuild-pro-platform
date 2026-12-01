import { type User } from "../../drizzle/schema";
import type { TrpcContext } from "../_core/context";
import { db } from "../db";

export type DemoDb = Awaited<ReturnType<typeof db>>;

export type DemoCtx = TrpcContext & { user: User };
