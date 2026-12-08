ALTER TABLE "vpn_bridge_routes" ADD COLUMN "transport_psk_ciphertext" text;--> statement-breakpoint
ALTER TABLE "vpn_bridge_routes" ADD COLUMN "transport_psk_nonce" text;--> statement-breakpoint
ALTER TABLE "vpn_bridge_routes" ADD COLUMN "transport_psk_auth_tag" text;--> statement-breakpoint
ALTER TABLE "vpn_bridge_routes" ADD COLUMN "transport_psk_key_version" integer;
