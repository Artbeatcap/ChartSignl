/**
 * withBuildGradleCustomizations
 *
 * Adds to android/app/build.gradle:
 * - Play Billing Library 8 dependency (required by RevenueCat purchases-android 9)
 * - resConfigs "en" to filter out unnecessary locale resources
 */
const { withAppBuildGradle } = require("expo/config-plugins");

function withBuildGradleCustomizations(config) {
  return withAppBuildGradle(config, (config) => {
    let buildGradle = config.modResults.contents;

    // --- Add resConfigs "en" inside defaultConfig ---
    if (!buildGradle.includes('resConfigs')) {
      buildGradle = buildGradle.replace(
        /defaultConfig\s*\{/,
        `defaultConfig {
        resConfigs "en"  // Only include English, filters out cb, fb`
      );
    }

    // RevenueCat purchases-android 9 requires Play Billing 8.
    // An older direct dependency can win resolution and make offerings come back empty.
    if (buildGradle.includes("com.android.billingclient:billing")) {
      buildGradle = buildGradle.replace(
        /com\.android\.billingclient:billing:[0-9.]+/g,
        "com.android.billingclient:billing:8.0.0"
      );
    } else {
      buildGradle = buildGradle.replace(
        /dependencies\s*\{/,
        `dependencies {
    implementation("com.android.billingclient:billing:8.0.0")`
      );
    }

    if (!buildGradle.includes('force "com.android.billingclient:billing:8.0.0"')) {
      buildGradle = buildGradle.replace(
        /dependencies\s*\{/,
        `configurations.all {
    resolutionStrategy {
        force "com.android.billingclient:billing:8.0.0"
    }
}

dependencies {`
      );
    }

    // --- Fix Kotlin version for SDK 52 (RN 0.76) ---
    buildGradle = buildGradle.replace(
      /kotlinVersion\s*=\s*["'][\d.]+["']/,
      'kotlinVersion = "2.0.21"'
    );

    config.modResults.contents = buildGradle;
    return config;
  });
}

module.exports = withBuildGradleCustomizations;
