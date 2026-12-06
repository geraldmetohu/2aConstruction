import { Redis } from "@upstash/redis";

// Upstash Redis – not used anywhere at the moment. Its settings come only from the hosting environment
// (REDIS_URL and REDIS_TOKEN); never write keys in code. Without them this is null.
const url = process.env.REDIS_URL, token = process.env.REDIS_TOKEN;
export const redis: Redis | null = url && token ? new Redis({ url, token }) : null;
