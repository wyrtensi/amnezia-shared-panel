ALTER TABLE "vpn_bridges" DROP CONSTRAINT "vpn_bridges_default_transport_valid";--> statement-breakpoint
ALTER TABLE "vpn_bridges" ADD CONSTRAINT "vpn_bridges_default_transport_valid" CHECK ("default_transport" IN ('frp_tcp', 'wytunnel', 'wypie'));--> statement-breakpoint
ALTER TABLE "vpn_bridge_routes" DROP CONSTRAINT "vpn_bridge_routes_transport_valid";--> statement-breakpoint
ALTER TABLE "vpn_bridge_routes" ADD CONSTRAINT "vpn_bridge_routes_transport_valid" CHECK ("transport" IN ('frp_tcp', 'wytunnel', 'wypie'));--> statement-breakpoint
CREATE UNIQUE INDEX "vpn_bridge_routes_node_wypie_port_unique" ON "vpn_bridge_routes" ("node_id", "transport_port") WHERE "transport" = 'wypie' AND "transport_port" IS NOT NULL;
