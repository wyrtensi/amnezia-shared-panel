import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  defaultPortalPolicy,
  deviceTypeSchema,
  LEGACY_DEVICE_TYPE_REPLACEMENT,
  RETIRED_STORED_DEVICE_TYPES,
  routeProfileSchema,
  WORKER_PERIOD_FIELDS,
  WORKER_PERIOD_FIELD_NAMES,
  type WorkerPeriodField,
} from "@amnezia/contracts";

// The device-type mapping exists twice: as a tested TypeScript table in
// @amnezia/contracts, and as SQL that actually runs. This test is the only
// thing holding the two together, so it reads the SQL as text on purpose.
const migration = readFileSync(
  fileURLToPath(
    new URL("../migrations/0012_device_type_platforms.sql", import.meta.url),
  ),
  "utf8",
);

describe("0012_device_type_platforms", () => {
  it("creates the enum the contract declares, in the same order", () => {
    const values = deviceTypeSchema.options
      .map((value) => `'${value}'`)
      .join(", ");
    expect(migration).toContain(
      `CREATE TYPE "public"."device_type" AS ENUM(${values})`,
    );
  });

  it("remaps every storable legacy value the way the contract says", () => {
    for (const legacy of RETIRED_STORED_DEVICE_TYPES) {
      expect(migration, legacy).toContain(
        `WHEN '${legacy}' THEN '${LEGACY_DEVICE_TYPE_REPLACEMENT[legacy]}'`,
      );
    }
  });

  it("never mentions a value the column could not hold", () => {
    expect(migration).not.toContain("'tablet'");
  });

  it("preserves the wording of rows that had no device label", () => {
    expect(migration).toContain('UPDATE "vpn_keys"');
    expect(migration).toContain('initcap("device_type"::text)');
    expect(migration).toContain(`IN ('desktop', 'laptop', 'phone')`);
  });

  it("takes the default off the column and puts it back", () => {
    expect(migration).toContain('"device_type" DROP DEFAULT');
    expect(migration).toContain(`"device_type" SET DEFAULT 'unspecified'`);
  });
});

describe("0013_install_guide_videos", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../migrations/0013_install_guide_videos.sql", import.meta.url)),
    "utf8",
  );

  it("adds the column without a default, so existing panels keep no videos", () => {
    expect(sql).toContain('ALTER TABLE "portal_policy"');
    expect(sql).toContain('ADD COLUMN "install_guide_videos" jsonb');
    // A NOT NULL or a default would rewrite every row for a value the guide
    // treats as absent anyway.
    expect(sql).not.toMatch(/NOT NULL|DEFAULT/i);
  });
});

describe("0067_endpoint_probe_alert_kind", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../migrations/0067_endpoint_probe_alert_kind.sql", import.meta.url)),
    "utf8",
  );

  it("adds the column nullable without a default, typed by the alert kind enum", () => {
    expect(sql).toContain('ALTER TABLE "node_vpn_endpoints"');
    expect(sql).toContain('ADD COLUMN "probe_alert_kind" "reachability_alert_kind"');
    // No incident is open on an address until a run opens one.
    expect(sql).not.toMatch(/NOT NULL|DEFAULT/i);
  });
});

describe("0068_node_state_address_based", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../migrations/0068_node_state_address_based.sql", import.meta.url)),
    "utf8",
  );

  it("adds a boolean that is false until a run judges the node by its addresses", () => {
    expect(sql).toContain('ALTER TABLE "node_reachability_state"');
    expect(sql).toMatch(/ADD COLUMN "address_based" boolean DEFAULT false NOT NULL/);
  });

  it("marks the nodes whose addresses already carry a verdict, so the widget keeps their rows", () => {
    expect(sql).toMatch(/UPDATE "node_reachability_state"[\s\S]*SET "address_based" = true/);
    expect(sql).toMatch(/"probe_status" IS NOT NULL/);
  });
});

describe("0069_awg_client_settings", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../migrations/0069_awg_client_settings.sql", import.meta.url)),
    "utf8",
  );

  it("adds the settings columns nullable with range checks", () => {
    for (const table of ["nodes", "node_vpn_endpoints", "users", "vpn_keys"]) {
      expect(sql).toMatch(new RegExp(`ALTER TABLE "${table}" ADD COLUMN "awg_mtu" integer;`));
      expect(sql).toMatch(new RegExp(`ALTER TABLE "${table}" ADD CONSTRAINT "${table}_awg_mtu_range" CHECK \\("awg_mtu" BETWEEN 1280 AND 1420\\)`));
    }
    expect(sql).toContain('ALTER TABLE "users" ADD COLUMN "awg_generator" jsonb;');
    expect(sql).toContain('ALTER TABLE "vpn_keys" ADD COLUMN "awg_generator" jsonb;');
    expect(sql).toContain('ALTER TABLE "node_vpn_endpoints" ADD COLUMN "awg_device_rules" jsonb;');
    const columns = sql.split("\n").filter((line) => line.includes("ADD COLUMN"));
    expect(columns).toHaveLength(7);
    for (const line of columns) expect(line).not.toMatch(/NOT NULL|DEFAULT/i);
  });
});

describe("0070_user_device_rules", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../migrations/0070_user_device_rules.sql", import.meta.url)),
    "utf8",
  );

  it("adds the user's device rules nullable without a default", () => {
    expect(sql).toContain('ALTER TABLE "users" ADD COLUMN "awg_device_rules" jsonb;');
    const columns = sql.split("\n").filter((line) => line.includes("ADD COLUMN"));
    expect(columns).toHaveLength(1);
    expect(sql).not.toMatch(/NOT NULL|DEFAULT/i);
  });
});

describe("0071_rule_version_important_notice", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../migrations/0071_rule_version_important_notice.sql", import.meta.url)),
    "utf8",
  );

  it("adds notice and delivery columns nullable without defaults plus partial index", () => {
    expect(sql).toContain('ALTER TABLE "route_rule_versions" ADD COLUMN "notified_at" timestamp with time zone;');
    expect(sql).toContain('ALTER TABLE "route_rule_versions" ADD COLUMN "notify_note" text;');
    expect(sql).toContain('ALTER TABLE "vpn_keys" ADD COLUMN "rules_delivered_at" timestamp with time zone;');
    expect(sql).toContain('CREATE INDEX "route_rule_versions_notified_idx"');
    const columns = sql.split("\n").filter((line) => line.includes("ADD COLUMN"));
    expect(columns).toHaveLength(3);
    for (const line of columns) expect(line).not.toMatch(/NOT NULL|DEFAULT/i);
  });
});

describe("0030_rule_version_pin", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../migrations/0030_rule_version_pin.sql", import.meta.url)),
    "utf8",
  );

  it("adds the pin nullable and without a default", () => {
    // The whole upgrade story: nothing is pinned on an existing panel, so the
    // worker keeps publishing exactly as it did before this column existed.
    expect(sql).toContain(
      'ALTER TABLE "route_rule_versions" ADD COLUMN "pinned_at" timestamp with time zone;',
    );
    expect(sql).not.toMatch(/ADD COLUMN[^;]*(NOT NULL|DEFAULT)/i);
  });

  it("lets the table itself refuse a second pin on one profile", () => {
    // The worker reads the pin to decide whether it may publish. Two pins for
    // one profile would make that read ambiguous, so it is a partial unique
    // index rather than only a rule the writing transaction keeps.
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "route_rule_versions_pinned_profile_unique" ON "route_rule_versions" USING btree ("profile") WHERE "route_rule_versions"."pinned_at" is not null',
    );
  });
});

describe("migration journal", () => {
  const journal = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../migrations/meta/_journal.json", import.meta.url)),
      "utf8",
    ),
  ) as { entries: Array<{ idx: number; when: number; tag: string }> };

  it("ends with the newest `when` of any entry", () => {
    // Drizzle applies a migration whose `when` is greater than the last one it
    // applied - NOT the one with the next `idx`. This journal is already out of
    // order once (0027 predates 0026), so a new migration generated on a clock
    // behind an existing entry would be silently skipped in production. The
    // last entry having the maximum `when` is what makes that impossible.
    const whens = journal.entries.map((entry) => entry.when);
    const last = journal.entries.at(-1);
    expect(last?.when).toBe(Math.max(...whens));
    // And it must be the only entry with that value, or "greater than the last
    // applied" would skip a tie.
    expect(whens.filter((when) => when === last?.when)).toHaveLength(1);
  });
});

describe("0029_worker_polling_periods", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL("../migrations/0029_worker_polling_periods.sql", import.meta.url),
    ),
    "utf8",
  );

  /** The column each period is stored in, in the contract's own order. */
  const columns: Record<string, string> = {
    telemetryPollSec: "telemetry_poll_sec",
    nodeMetricsSampleSec: "node_metrics_sample_sec",
    nodeMetricsRetentionDays: "node_metrics_retention_days",
    peerSampleSec: "peer_sample_sec",
    maintenanceIntervalSec: "maintenance_interval_sec",
    agentReleaseRefreshSec: "agent_release_refresh_sec",
    ruleFetchIntervalSec: "rule_fetch_interval_sec",
    accessReconcileSec: "access_reconcile_sec",
  };

  it("has a column for every period the contract named at the time", () => {
    // Not WORKER_PERIOD_FIELD_NAMES itself: a period added later (see
    // 0032_offboarded_user_retention) gets its own migration, so the live list
    // has grown past what THIS migration added. This literal is what 0029
    // actually shipped.
    expect(Object.keys(columns)).toEqual([
      "telemetryPollSec",
      "nodeMetricsSampleSec",
      "nodeMetricsRetentionDays",
      "peerSampleSec",
      "maintenanceIntervalSec",
      "agentReleaseRefreshSec",
      "ruleFetchIntervalSec",
      "accessReconcileSec",
    ] satisfies WorkerPeriodField[]);
  });

  it("adds every column nullable and without a default", () => {
    // This is the whole upgrade story: a null column means "use the worker's
    // default", so an existing panel keeps exactly the periods it had. A
    // default here would silently re-time every deployment on upgrade.
    for (const column of Object.values(columns)) {
      expect(sql, column).toContain(
        `ALTER TABLE "portal_policy" ADD COLUMN "${column}" integer;`,
      );
    }
    expect(sql).not.toMatch(/ADD COLUMN[^;]*(NOT NULL|DEFAULT)/i);
  });

  it("guards each column with the range the contract validates", () => {
    // The table is the last line of defence for a value that never came
    // through the API. It has to agree with the bounds the API enforces, or
    // one of them is wrong and nobody finds out until a write is refused.
    for (const [field, column] of Object.entries(columns)) {
      const { min, max } = WORKER_PERIOD_FIELDS[field as WorkerPeriodField];
      expect(sql, column).toContain(
        `CHECK ("portal_policy"."${column}" IS NULL OR ("portal_policy"."${column}" >= ${min} AND "portal_policy"."${column}" <= ${max}))`,
      );
    }
  });
});

describe("0031_install_reminder_policy", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL("../migrations/0031_install_reminder_policy.sql", import.meta.url),
    ),
    "utf8",
  );

  it("adds the column NOT NULL and defaulted to true", () => {
    // The opposite of 0029's story, and deliberately so: an unset period means
    // "use the worker's default", while an unset flag here would mean "no
    // warning". The warning is what an existing panel should keep on upgrade —
    // its users are the ones still running a client too old to read an AWG 3.1
    // key — so the default is written into the column rather than inferred.
    expect(sql).toContain(
      'ALTER TABLE "portal_policy" ADD COLUMN "show_install_reminder" boolean DEFAULT true NOT NULL;',
    );
  });

  it("matches the default the contract hands out", () => {
    expect(defaultPortalPolicy.showInstallReminder).toBe(true);
  });
});

describe("0032_offboarded_user_retention", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL(
        "../migrations/0032_offboarded_user_retention.sql",
        import.meta.url,
      ),
    ),
    "utf8",
  );

  it("adds the column nullable and without a default, like the other periods", () => {
    // Same upgrade story as 0029: null means "use the worker's default", so an
    // existing panel keeps purging on exactly the window it always implicitly
    // had (the contract's fallback) until an admin sets one.
    expect(sql).toContain(
      'ALTER TABLE "portal_policy" ADD COLUMN "offboarded_user_retention_days" integer;',
    );
    expect(sql).not.toMatch(/ADD COLUMN[^;]*(NOT NULL|DEFAULT)/i);
  });

  it("guards the column with the range the contract validates", () => {
    const { min, max } =
      WORKER_PERIOD_FIELDS.offboardedUserRetentionDays;
    expect(sql).toContain(
      `CHECK ("portal_policy"."offboarded_user_retention_days" IS NULL OR ("portal_policy"."offboarded_user_retention_days" >= ${min} AND "portal_policy"."offboarded_user_retention_days" <= ${max}))`,
    );
  });

  it("is the field the contract added after the original eight", () => {
    // Not `.at(-1)`: a later period (see 0033_completed_job_retention) is
    // added after this one, so the live list has grown past what THIS
    // migration shipped. The position itself never moves.
    expect(WORKER_PERIOD_FIELD_NAMES.indexOf("offboardedUserRetentionDays")).toBe(
      8,
    );
  });
});

describe("0033_completed_job_retention", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL(
        "../migrations/0033_completed_job_retention.sql",
        import.meta.url,
      ),
    ),
    "utf8",
  );

  it("adds the column nullable and without a default, like the other periods", () => {
    // Same upgrade story as 0029/0032: null means "use the worker's default",
    // so an existing panel keeps pruning completed jobs on exactly the window
    // it always implicitly had (the contract's fallback) until an admin sets
    // one.
    expect(sql).toContain(
      'ALTER TABLE "portal_policy" ADD COLUMN "completed_job_retention_days" integer;',
    );
    expect(sql).not.toMatch(/ADD COLUMN[^;]*(NOT NULL|DEFAULT)/i);
  });

  it("guards the column with the range the contract validates", () => {
    const { min, max } = WORKER_PERIOD_FIELDS.completedJobRetentionDays;
    expect(sql).toContain(
      `CHECK ("portal_policy"."completed_job_retention_days" IS NULL OR ("portal_policy"."completed_job_retention_days" >= ${min} AND "portal_policy"."completed_job_retention_days" <= ${max}))`,
    );
  });

  it("is the field the contract added most recently", () => {
    expect(WORKER_PERIOD_FIELD_NAMES.at(-1)).toBe("completedJobRetentionDays");
  });

  it("indexes the job_outbox key lookup two callers already pay unindexed", () => {
    // apps/control-api's deleteNode and keys/purge both scan job_outbox by
    // this same expression with no index today; the worker's stuck-revoke
    // re-arm sweep (Task 10) adds a third, per-key, caller on every
    // maintenance run.
    expect(sql).toContain(
      `CREATE INDEX "job_outbox_key_id_idx" ON "job_outbox" USING btree (("payload"->>'keyId'));`,
    );
  });
});

describe("0034_auto_purge_offboarded_users", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL(
        "../migrations/0034_auto_purge_offboarded_users.sql",
        import.meta.url,
      ),
    ),
    "utf8",
  );

  it("adds the column NOT NULL and defaulted to false", () => {
    // The opposite upgrade story from 0031's showInstallReminder: there the
    // unset value had to keep the existing behaviour ON, here it has to keep
    // it OFF. Deleting a user row is irreversible, so a panel upgraded from
    // before this column existed must stop auto-purging, not keep doing it.
    expect(sql).toContain(
      'ALTER TABLE "portal_policy" ADD COLUMN "auto_purge_offboarded_users" boolean DEFAULT false NOT NULL;',
    );
  });

  it("matches the default the contract hands out", () => {
    expect(defaultPortalPolicy.autoPurgeOffboardedUsers).toBe(false);
  });
});

describe("0035_drop_whitelist_profile", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL(
        "../migrations/0035_drop_whitelist_profile.sql",
        import.meta.url,
      ),
    ),
    "utf8",
  );

  // The dynamic half of this coverage — the guard actually firing against a
  // real database, and the migration actually running clean once no key uses
  // the profile — is `migration0035Guard.integration.test.ts`. This file only
  // pins the SQL text, the way every other hand-written migration above does.

  it("refuses before touching anything if a key still uses the profile", () => {
    // The one rule this whole migration exists to protect: a vpn_keys row is
    // never deleted here, because a stranded peer on a node cannot be found by
    // reconcile or a revoke once its row is gone. The guard has to run FIRST,
    // before any other statement in this file.
    const guardIndex = sql.indexOf("RAISE EXCEPTION");
    expect(guardIndex).toBeGreaterThan(-1);
    expect(sql.indexOf("DELETE FROM")).toBeGreaterThan(guardIndex);
    expect(sql).toContain(
      'SELECT count(*) INTO stuck FROM "vpn_keys" WHERE "route_profile" = \'ru_whitelist\'',
    );
    expect(sql).toMatch(/RAISE EXCEPTION 'ru_whitelist is being removed but/);
    // Never a DELETE against vpn_keys anywhere in this file.
    expect(sql).not.toMatch(/DELETE FROM "vpn_keys"/);
  });

  it("drops the feed rows for the retired profile, which carry no peer", () => {
    expect(sql).toContain(
      'DELETE FROM "route_rule_versions" WHERE "profile" = \'ru_whitelist\';',
    );
  });

  it("recreates the enum with exactly what the contract still lists", () => {
    const values = routeProfileSchema.options.map((value) => `'${value}'`).join(", ");
    expect(sql).toContain(`CREATE TYPE "public"."route_profile" AS ENUM(${values})`);
    expect(routeProfileSchema.options).not.toContain("ru_whitelist");
  });

  it("moves both columns to the new enum only after the rows that would not fit it are gone", () => {
    const deleteIndex = sql.indexOf('DELETE FROM "route_rule_versions"');
    const createTypeIndex = sql.indexOf('CREATE TYPE "public"."route_profile"');
    const vpnKeysCastIndex = sql.indexOf('ALTER TABLE "vpn_keys" ALTER COLUMN "route_profile"');
    const ruleVersionsCastIndex = sql.indexOf(
      'ALTER TABLE "route_rule_versions" ALTER COLUMN "profile"',
    );
    expect(deleteIndex).toBeGreaterThan(-1);
    expect(createTypeIndex).toBeGreaterThan(deleteIndex);
    expect(vpnKeysCastIndex).toBeGreaterThan(createTypeIndex);
    expect(ruleVersionsCastIndex).toBeGreaterThan(createTypeIndex);
    expect(sql).toContain('DROP TYPE "public"."route_profile_old";');
  });

  it("strips the retired key from stored JSON instead of leaving it dangling", () => {
    expect(sql).toContain(
      '"custom_routes" = "custom_routes" - \'ru_whitelist\'',
    );
    expect(sql).toContain('"payload" = "payload" - \'ru_whitelist\'');
  });

  it("gives global_route_overrides a default matching the narrower contract", () => {
    expect(sql).toContain(
      'ALTER TABLE "global_route_overrides" ALTER COLUMN "payload" SET DEFAULT ' +
        '\'{"ru_blacklist":{"add":{"cidrs":[],"domains":[]},"exclude":{"cidrs":[],"domains":[]}}}\'::jsonb;',
    );
  });
});

describe("0037_notice_counters", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL("../migrations/0037_notice_counters.sql", import.meta.url),
    ),
    "utf8",
  );

  it("adds the policy flag NOT NULL and defaulted to true", () => {
    // Same upgrade story as 0031's showInstallReminder: an unset flag would
    // mean "no notice", and the panels whose users run stale clients are
    // exactly the ones that must keep it.
    expect(sql).toContain(
      'ALTER TABLE "portal_policy" ADD COLUMN "show_update_notice" boolean DEFAULT true NOT NULL;',
    );
  });

  it("matches the default the contract hands out", () => {
    expect(defaultPortalPolicy.showUpdateNotice).toBe(true);
  });

  it("starts both counters at zero", () => {
    for (const column of ["install_notice_acks", "update_notice_acks"]) {
      expect(sql).toContain(
        `ALTER TABLE "users" ADD COLUMN "${column}" integer DEFAULT 0 NOT NULL;`,
      );
    }
  });

  it("seeds the install counter so an upgrade does not re-warn everybody", () => {
    // The counter replaces a rule derived from vpn_keys.key_number. Left at
    // zero it would tell every existing account it was on its first key, which
    // is precisely the false reading this column exists to end — so the
    // migration carries the old rule's population across once.
    expect(sql).toContain('UPDATE "users" SET "install_notice_acks" = 1');
    expect(sql).toContain('FROM "vpn_keys" WHERE "vpn_keys"."owner_id" = "users"."id"');
  });

  it("does not seed the update counter", () => {
    // The update notice is new: nobody has answered it, so everybody is owed
    // their showings. Seeding it would ship the feature switched off.
    expect(sql).not.toContain('SET "update_notice_acks" =');
  });
});

describe("0063_shared_reachability_widget", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../migrations/0063_shared_reachability_widget.sql", import.meta.url)),
    "utf8",
  );

  it("adds the shared widget id nullable, so a panel without one sends a new widget", () => {
    expect(sql).toContain('ADD COLUMN "widget_shared_id" text;');
  });

  it("carries the widget sent before sharing across as a copy to replace", () => {
    // Without the row the next refresh could not unpin the old message.
    expect(sql).toContain('INSERT INTO "reachability_widget_messages"');
    expect(sql).toContain('SELECT "widget_chat_id", "widget_message_id", NULL, "widget_sent_at"');
  });

  it("keeps the old columns, so an older image still starts", () => {
    expect(sql).not.toMatch(/DROP COLUMN/i);
  });
});

describe("0064_endpoint_primary_name", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../migrations/0064_endpoint_primary_name.sql", import.meta.url)),
    "utf8",
  );

  it("renames only a first address that still has the generated name", () => {
    expect(sql).toContain('"e"."ordinal" = 1');
    // The exact form 0060 generated: a set name or a public name never matches.
    expect(sql).toContain(`"e"."name" = left("n"."name", 118) || '-1'`);
    expect(sql).toContain('SET "name" = left("n"."name", 120)');
  });
});

describe("0072_node_egress_and_endpoint_variants", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL("../migrations/0072_node_egress_and_endpoint_variants.sql", import.meta.url),
    ),
    "utf8",
  );

  it("creates node_egress_ips and node_egress_service_check_results tables", () => {
    expect(sql).toContain('CREATE TABLE "node_egress_ips"');
    expect(sql).toContain('BETWEEN 200 AND 219');
    expect(sql).toContain('CREATE TABLE "node_egress_service_check_results"');
  });

  it("extends nodes, replaces endpoint uniqueness with NULLS NOT DISTINCT, and backfills legacy awg3 keys", () => {
    expect(sql).toContain('ADD COLUMN "egress_mode" text DEFAULT \'masquerade\' NOT NULL');
    expect(sql).toContain('DROP INDEX IF EXISTS "node_vpn_endpoints_address_unique"');
    expect(sql).toContain('UPDATE "node_vpn_endpoints" SET "entry_name" = "name"');
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "node_vpn_endpoints_address_egress_unique" ON "node_vpn_endpoints" ("node_id", "address", "egress_ip_id") NULLS NOT DISTINCT',
    );
    expect(sql).toContain('ADD COLUMN "tunnel_ipv4" text');
    expect(sql).toContain(`AND "k"."protocol" = 'awg3'`);
  });
});

describe("0073_bridge_wytunnel_and_key_notices", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL("../migrations/0073_bridge_wytunnel_and_key_notices.sql", import.meta.url),
    ),
    "utf8",
  );

  it("adds wytunnel bridge transport columns with backwards-compatible defaults", () => {
    expect(sql).toContain('ADD COLUMN "default_transport" text DEFAULT \'frp_tcp\' NOT NULL');
    expect(sql).toContain('ADD COLUMN "frps_enabled" boolean DEFAULT true NOT NULL');
    expect(sql).toContain('ADD COLUMN "transport" text DEFAULT \'frp_tcp\' NOT NULL');
    expect(sql).toContain('ADD COLUMN "transport_port" integer');
    expect(sql).toContain('ADD COLUMN "transport_config_json" jsonb DEFAULT \'{}\'::jsonb NOT NULL');
    expect(sql).toContain('ADD COLUMN "observed_telemetry" jsonb');
  });

  it("adds key-update notice, config delivery, and per-variant protocol columns nullable", () => {
    for (const table of ["nodes", "node_egress_ips", "node_vpn_endpoints"]) {
      expect(sql).toContain(`ALTER TABLE "${table}" ADD COLUMN "key_update_notified_at" timestamp with time zone;`);
      expect(sql).toContain(`ALTER TABLE "${table}" ADD COLUMN "key_update_notify_note" text;`);
    }
    expect(sql).toContain('ALTER TABLE "node_vpn_endpoints" ADD COLUMN "enabled_protocols" jsonb;');
    expect(sql).toContain('ALTER TABLE "vpn_keys" ADD COLUMN "config_delivered_at" timestamp with time zone;');
  });
});

describe("0075_wytunnel_reverse_and_panel_door", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL("../migrations/0075_wytunnel_reverse_and_panel_door.sql", import.meta.url),
    ),
    "utf8",
  );

  it("adds reverse_transport_port with partial unique index and bridge panel door columns", () => {
    expect(sql).toContain('ALTER TABLE "vpn_bridge_routes" ADD COLUMN "reverse_transport_port" integer;');
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "vpn_bridge_routes_bridge_reverse_port_uidx" ON "vpn_bridge_routes" ("bridge_id", "reverse_transport_port") WHERE "reverse_transport_port" IS NOT NULL AND "state" IN (\'draft\', \'active\', \'retiring\');',
    );
    expect(sql).toContain(
      'ALTER TABLE "vpn_bridges" ADD COLUMN "panel_door_mode" text DEFAULT \'direct\' NOT NULL;',
    );
    expect(sql).toContain(
      'ALTER TABLE "vpn_bridges" ADD COLUMN "panel_door_local_port" integer DEFAULT 14443 NOT NULL;',
    );
  });
});

describe("0077_bridge_wypie_transport", () => {
  const sql = readFileSync(
    fileURLToPath(new URL("../migrations/0077_bridge_wypie_transport.sql", import.meta.url)),
    "utf8",
  );

  it("extends bridge transport checks to allow wypie and adds node UDP port uniqueness", () => {
    expect(sql).toContain("CHECK (\"default_transport\" IN ('frp_tcp', 'wytunnel', 'wypie'))");
    expect(sql).toContain("CHECK (\"transport\" IN ('frp_tcp', 'wytunnel', 'wypie'))");
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "vpn_bridge_routes_node_wypie_port_unique" ON "vpn_bridge_routes" ("node_id", "transport_port") WHERE "transport" = \'wypie\' AND "transport_port" IS NOT NULL;',
    );
  });
});
