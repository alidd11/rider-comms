import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL, PRIVATE_DEVICE_DIRECTORY_PROTOCOL } from '../src/auth/privateDeviceContract.ts';
import { PRIVATE_KEY_PACKAGE_PROTOCOL } from '../src/auth/privateKeyPackageContract.ts';

test('native package is Apple-only and its source deliberately has no key replacement or export method', async () => {
  const path = new URL('../modules/rider-private-device/', import.meta.url);
  const config = JSON.parse(await readFile(new URL('expo-module.config.json', path), 'utf8'));
  assert.deepEqual(config.platforms, ['apple']);
  assert.deepEqual(config.apple.modules, ['RiderPrivateDeviceModule']);
  const podspec = await readFile(new URL('ios/RiderPrivateDevice.podspec', path), 'utf8');
  assert.match(podspec, /s\.frameworks = 'CryptoKit', 'Security'/);
  const source = await readFile(new URL('ios/RiderPrivateDeviceModule.swift', path), 'utf8');
  assert.ok(source.includes(PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL));
  assert.ok(source.includes(PRIVATE_DEVICE_DIRECTORY_PROTOCOL));
  const directory = source.split('AsyncFunction("signDirectoryChallenge")')[1].split('AsyncFunction("signKeyPackageChallengeV2")')[0];
  assert.match(directory, /loadKey\(account\)/);
  assert.match(directory, /\[directoryProtocolName, account, deviceId, kind, targetId, challengeId, nonce\]/);
  assert.doesNotMatch(directory, /prepareKey|SecItemAdd|privateKey|key\.rawRepresentation/);
  assert.ok(source.includes(PRIVATE_KEY_PACKAGE_PROTOCOL));
  assert.doesNotMatch(source, /rider-comms:private-device-key-package:v1/);
  assert.match(source,/fields.count == 14/);
  assert.match(source,/Int64\(fields\[11\]\) != nil/);
  const keyPackage = source.split('AsyncFunction("signKeyPackageChallengeV2")')[1];
  assert.match(keyPackage,/loadKey\(account\)/);
  assert.match(keyPackage,/validKeyPackageFields\(account, fields\)/);
  assert.match(keyPackage,/key.publicKey.rawRepresentation.base64URL == expectedPublicKey/);
  assert.match(keyPackage,/\[keyPackageProtocolName, fields\[0\], account\] \+ Array\(fields.dropFirst\(\)\)/);
  assert.doesNotMatch(keyPackage,/prepareKey|SecItemAdd|privateKey|key\.rawRepresentation/);
  assert.match(source, /kSecAttrAccessibleWhenUnlockedThisDeviceOnly/);
  assert.match(source, /kSecAttrSynchronizable as String: false/);
  assert.doesNotMatch(source, /SecItemUpdate|SecItemDelete|print\(|NSLog/);
  assert.deepEqual([...source.matchAll(/AsyncFunction\("([^"]+)"\)/g)].map(x => x[1]),
    ['prepareBootstrapKey', 'signBootstrapChallenge', 'signDirectoryChallenge', 'signKeyPackageChallengeV2']);
});
