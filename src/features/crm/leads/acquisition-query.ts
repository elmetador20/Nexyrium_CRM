import { sql } from "drizzle-orm";
import { leads } from "@/db/schema";
import { ACQUISITION_PREFIX } from "./acquisition-source";
export function acquisitionExpression() {
  return sql`coalesce(
          case when split_part(${leads.sourceDetails}, chr(10), 1) in
            (${ACQUISITION_PREFIX + "organic"}, ${ACQUISITION_PREFIX + "meta ad"},
             ${ACQUISITION_PREFIX + "google ad"}, ${ACQUISITION_PREFIX + "partner"})
          then substring(split_part(${leads.sourceDetails}, chr(10), 1) from ${ACQUISITION_PREFIX.length + 1})
          end,
          case when lower(${leads.source}) like 'meta:%' then 'meta ad'
               else lower(trim(${leads.source})) end
        )`;
}

