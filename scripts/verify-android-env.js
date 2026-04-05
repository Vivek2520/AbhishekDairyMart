const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function runCommand(command, args) {
    try {
        const output = execFileSync(command, args, {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe']
        });
        return { ok: true, output: output.trim() };
    } catch (error) {
        const stderr = String(error.stderr || error.message || '').trim();
        return { ok: false, output: stderr };
    }
}

function exists(targetPath) {
    return !!targetPath && fs.existsSync(targetPath);
}

function printResult(ok, label, details) {
    console.log(`${ok ? 'PASS' : 'FAIL'} | ${label}${details ? ` | ${details}` : ''}`);
}

function main() {
    const cwd = process.cwd();
    const javaHome = process.env.JAVA_HOME || '';
    const androidHome = process.env.ANDROID_HOME || '';
    const androidSdkRoot = process.env.ANDROID_SDK_ROOT || '';
    const studioPath = process.env.CAPACITOR_ANDROID_STUDIO_PATH
        || 'C:\\Program Files\\Android\\Android Studio\\bin\\studio64.exe';
    const bundledJbrPath = 'C:\\Program Files\\Android\\Android Studio\\jbr';

    const checks = [
        {
            label: 'Capacitor Android project exists',
            ok: exists(path.join(cwd, 'android', 'gradlew.bat')),
            details: path.join(cwd, 'android', 'gradlew.bat')
        },
        {
            label: 'JAVA_HOME is configured',
            ok: !!javaHome && exists(javaHome),
            details: javaHome || 'not set'
        },
        {
            label: 'Android Studio executable exists',
            ok: exists(studioPath),
            details: studioPath
        },
        {
            label: 'Bundled Android Studio JBR exists',
            ok: exists(bundledJbrPath),
            details: bundledJbrPath
        },
        {
            label: 'ANDROID_HOME or ANDROID_SDK_ROOT is configured',
            ok: (!!androidHome && exists(androidHome)) || (!!androidSdkRoot && exists(androidSdkRoot)),
            details: androidHome || androidSdkRoot || 'not set'
        }
    ];

    checks.forEach((check) => printResult(check.ok, check.label, check.details));

    const javaVersion = runCommand('java', ['-version']);
    printResult(javaVersion.ok, 'java command available', javaVersion.output.split('\n')[0] || javaVersion.output);

    const adbVersion = runCommand('adb', ['version']);
    printResult(adbVersion.ok, 'adb command available', adbVersion.output.split('\n')[0] || adbVersion.output);

    const sdkBase = androidHome || androidSdkRoot;
    if (sdkBase) {
        printResult(
            exists(path.join(sdkBase, 'platform-tools', 'adb.exe')),
            'SDK platform-tools installed',
            path.join(sdkBase, 'platform-tools', 'adb.exe')
        );
        printResult(
            exists(path.join(sdkBase, 'emulator', 'emulator.exe')),
            'Android emulator installed',
            path.join(sdkBase, 'emulator', 'emulator.exe')
        );
    }

    console.log('\nRecommended Windows setup:');
    console.log(`- JAVA_HOME=${bundledJbrPath}`);
    console.log(`- ANDROID_HOME=${androidHome || 'C:\\Users\\<you>\\AppData\\Local\\Android\\Sdk'}`);
    console.log(`- Add %ANDROID_HOME%\\platform-tools to PATH`);
}

main();
