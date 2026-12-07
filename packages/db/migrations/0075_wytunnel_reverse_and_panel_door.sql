ALTER TABLE "vpn_bridge_routes" ADD COLUMN "reverse_transport_port" integer;--> statement-breakpoint
ALTER TABLE "vpn_bridge_routes" ADD CONSTRAINT "vpn_bridge_routes_reverse_transport_port_range" CHECK ("reverse_transport_port" IS NULL OR "reverse_transport_port" BETWEEN 1 AND 65535);--> statement-breakpoint
CREATE UNIQUE INDEX "vpn_bridge_routes_bridge_reverse_port_uidx" ON "vpn_bridge_routes" ("bridge_id", "reverse_transport_port") WHERE "reverse_transport_port" IS NOT NULL AND "state" IN ('draft', 'active', 'retiring');--> statement-breakpoint
ALTER TABLE "vpn_bridges" ADD COLUMN "panel_door_mode" text DEFAULT 'direct' NOT NULL;--> statement-breakpoint
ALTER TABLE "vpn_bridges" ADD CONSTRAINT "vpn_bridges_panel_door_mode_valid" CHECK ("panel_door_mode" IN ('direct', 'tunnel', 'auto'));--> statement-breakpoint
ALTER TABLE "vpn_bridges" ADD COLUMN "panel_door_local_port" integer DEFAULT 14443 NOT NULL;--> statement-breakpoint
ALTER TABLE "vpn_bridges" ADD CONSTRAINT "vpn_bridges_panel_door_local_port_range" CHECK ("panel_door_local_port" BETWEEN 1024 AND 65535);
