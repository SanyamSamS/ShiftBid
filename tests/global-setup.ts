import { migrate } from "../scripts/migrate";

export default async function setup() {
  await migrate(process.env.TEST_DATABASE_URL ?? "postgres://postgres@/shiftbid_test?host=/tmp");
}
