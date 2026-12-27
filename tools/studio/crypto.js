// tools/studio/crypto.js
// 使用 Web Crypto API（PBKDF2-SHA256 + AES-GCM-256）對遠端模式的敏感憑證進行密碼加密。
// 永不以明文存入 localStorage。

(function (global) {
  'use strict';

  const VAULT_KEY = 'zack_studio_vault_v1';
  const ITERATIONS = 250000;

  function bytesToBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function isAvailable() {
    return Boolean(global.crypto && global.crypto.subtle && global.isSecureContext);
  }

  async function deriveKey(passphrase, salt) {
    const enc = new TextEncoder();
    const baseKey = await global.crypto.subtle.importKey(
      'raw',
      enc.encode(passphrase),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return global.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations: ITERATIONS,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptVault(payloadObj, passphrase) {
    if (!isAvailable()) {
      throw new Error('目前瀏覽環境不支援 Web Crypto（需 HTTPS、localhost 或 file:// 安全環境）');
    }
    if (!passphrase || passphrase.length < 6) {
      throw new Error('加密密碼至少需要 6 個字元');
    }
    const salt = global.crypto.getRandomValues(new Uint8Array(16));
    const iv = global.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passphrase, salt);
    const plaintext = new TextEncoder().encode(JSON.stringify(payloadObj));
    const ciphertext = new Uint8Array(
      await global.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
    );
    const record = {
      v: 1,
      iter: ITERATIONS,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ct: bytesToBase64(ciphertext),
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(VAULT_KEY, JSON.stringify(record));
    return record;
  }

  async function decryptVault(passphrase) {
    if (!isAvailable()) {
      throw new Error('目前瀏覽環境不支援 Web Crypto');
    }
    const raw = localStorage.getItem(VAULT_KEY);
    if (!raw) throw new Error('尚未建立加密保險庫');
    const record = JSON.parse(raw);
    const salt = base64ToBytes(record.salt);
    const iv = base64ToBytes(record.iv);
    const ct = base64ToBytes(record.ct);
    const key = await deriveKey(passphrase, salt);
    try {
      const plainBuf = await global.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return JSON.parse(new TextDecoder().decode(plainBuf));
    } catch {
      throw new Error('密碼錯誤或保險庫資料已損毀');
    }
  }

  function hasVault() {
    try {
      return Boolean(localStorage.getItem(VAULT_KEY));
    } catch {
      return false;
    }
  }

  function clearVault() {
    try {
      localStorage.removeItem(VAULT_KEY);
    } catch {
      // ignore
    }
  }

  global.StudioCrypto = {
    isAvailable,
    encryptVault,
    decryptVault,
    hasVault,
    clearVault,
  };
})(window);
