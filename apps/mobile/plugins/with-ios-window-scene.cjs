const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { withAppDelegate, withInfoPlist } = require("expo/config-plugins");

const sceneStart = "// BEGIN DOCA WINDOW SCENE";
const sceneEnd = "// END DOCA WINDOW SCENE";
const startInAppDelegate = `#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif`;

module.exports = function withIosWindowScene(config) {
  config = withInfoPlist(config, (mod) => {
    mod.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [{
          UISceneConfigurationName: "Doca Window",
          UISceneDelegateClassName: "$(PRODUCT_MODULE_NAME).DocaSceneDelegate",
        }],
      },
    };
    return mod;
  });

  return withAppDelegate(config, (mod) => {
    const { contents, language } = mod.modResults;
    const sceneDelegate = readFileSync(join(__dirname, "DocaSceneDelegate.swift"), "utf8").trimEnd();
    const sceneSource = `${sceneStart}\n${sceneDelegate}\n${sceneEnd}`;
    const generated = new RegExp(`${sceneStart}\\n[\\s\\S]*?\\n${sceneEnd}`);
    if (generated.test(contents)) {
      mod.modResults.contents = contents.replace(generated, () => sceneSource);
      return mod;
    }
    if (language !== "swift" || !contents.includes(startInAppDelegate)) {
      throw new Error("Review the Expo AppDelegate template before configuring the Doca window scene.");
    }
    mod.modResults.contents = contents
      .replace("  var window: UIWindow?", "  var window: UIWindow?\n  var applicationLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?")
      .replace(startInAppDelegate, "    applicationLaunchOptions = launchOptions")
      + `\n${sceneSource}\n`;
    return mod;
  });
};
