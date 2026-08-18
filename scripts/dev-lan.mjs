#!/usr/bin/env node
/**
 * Runs both halves bound to this machine's LAN address, so other devices on the
 * same wifi can play.
 *
 * The reason this needs a script at all: the browser talks to the socket server
 * directly, so `NEXT_PUBLIC_SERVER_URL` has to be an address the *phone* can
 * reach. Left as localhost, every guest would try to connect to their own device.
 */
import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";

const lanAddress = () => {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) return address.address;
    }
  }
  return null;
};

const host = lanAddress();
if (!host) {
  console.error("No LAN address found — are you on wifi?");
  process.exit(1);
}

const client = `http://${host}:3000`;
const server = `http://${host}:4000`;
console.log(`\n  Share this with your friends on the same wifi:\n\n    ${client}\n`);
console.log(`  (server on ${server})\n`);

spawn("npm", ["run", "dev"], {
  stdio: "inherit",
  env: {
    ...process.env,
    NEXT_PUBLIC_SERVER_URL: server,
    CLIENT_ORIGIN: client,
    // Lets `next dev` serve its own assets to the phones on the wifi.
    LAN_HOST: host,
  },
}).on("exit", (code) => process.exit(code ?? 0));
