import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "tw.schoolfair.drivethru",
  appName: "班級得來速",
  webDir: "dist",
  android: {
    allowMixedContent: true,
  },
};

export default config;
