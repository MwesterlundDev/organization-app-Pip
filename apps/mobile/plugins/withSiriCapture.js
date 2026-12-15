/**
 * Adds the Siri action to the generated iOS project. It has to be compiled into the app target
 * itself for iOS to find it, and `expo prebuild` recreates ios/, so this re-adds it each time.
 */
const { copyFileSync } = require('node:fs');
const { join } = require('node:path');
const { IOSConfig, withDangerousMod, withXcodeProject } = require('expo/config-plugins');

const FILE = 'PipCaptureIntent.swift';

module.exports = function withSiriCapture(config) {
  const copied = withDangerousMod(config, [
    'ios',
    (mod) => {
      const { platformProjectRoot, projectName } = mod.modRequest;
      copyFileSync(join(__dirname, 'siri', FILE), join(platformProjectRoot, projectName, FILE));
      return mod;
    },
  ]);

  return withXcodeProject(copied, (mod) => {
    const { projectName } = mod.modRequest;
    const filepath = `${projectName}/${FILE}`;
    if (!mod.modResults.hasFile(filepath)) {
      IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
        filepath,
        groupName: projectName,
        project: mod.modResults,
      });
    }
    return mod;
  });
};
