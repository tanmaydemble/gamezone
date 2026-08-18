/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // @gamezone/shared ships TypeScript source so client and server share one
  // definition of every socket event and room shape with no build step.
  transpilePackages: ["@gamezone/shared"],
  // The dev overlay badge sits bottom-left, right on top of the first card in
  // your hand, and swallows the click. The table needs that corner more.
  devIndicators: false,
  // `next dev` blocks cross-origin requests to its own dev assets, which breaks
  // playing from a phone on the same wifi. `npm run dev:lan` passes this host in;
  // the private ranges are listed too so a changed DHCP lease doesn't break it.
  allowedDevOrigins: [process.env.LAN_HOST, "192.168.*.*", "10.*.*.*"].filter(Boolean),
};

export default nextConfig;
