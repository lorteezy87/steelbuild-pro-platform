import { carryForwardJob } from "../../server/services/carryForward";
const r = await carryForwardJob(
  330001,
  1,
  "Carried forward (admin-confirmed): stair builder flights verified/updated 11/09–11/10; pieces unchanged in the field, milestones kept with original dates.",
  process.argv[2] !== "apply"
);
console.log(
  JSON.stringify(
    {
      ...r,
      notInCatalog: r.notInCatalog.length,
      sample: r.notInCatalog.slice(0, 8),
    },
    null,
    1
  )
);
process.exit(0);
