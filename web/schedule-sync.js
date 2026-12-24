// Android 的相对路径指向 APK 内的快照，只能用于解锁，不能作为联网结果。
const LOCAL_URL = 'data/schedule.enc.json';
const PAGES_URL = 'https://boccaccio-0.github.io/hhu-schedule/data/schedule.enc.json';
const RAW_URL = 'https://raw.githubusercontent.com/Boccaccio-0/hhu-schedule/main/web/data/schedule.enc.json';
const TIMEOUT_MS = 6000;

function b64ToBytes(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

export async function decryptEnvelope(envelope, passphrase) {
  const encoder = new TextEncoder();
  const salt = b64ToBytes(envelope.salt);
  const iv = b64ToBytes(envelope.iv);
  const ciphertext = b64ToBytes(envelope.ct);
  const baseKey = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: envelope.iter || 200000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  if (envelope.payloadHash) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', plaintext));
    const actual = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (actual !== envelope.payloadHash) throw new Error('课表文件校验失败');
  }
  return JSON.parse(new TextDecoder().decode(plaintext));
}

async function fetchEnvelope(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`课表服务返回 HTTP ${response.status}`);
    // 等到正文也读完再清除超时，避免只收到响应头时一直等待。
    return await response.json();
  } catch (error) {
    if (controller.signal.aborted) throw new Error('连接超时，请检查网络后重试');
    if (error instanceof TypeError) throw new Error('无法连接课表服务，请检查网络后重试');
    if (error instanceof SyntaxError) throw new Error('课表服务返回的数据格式有误');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function readSchedule(envelope, passphrase, previousUpdated) {
  if (!['salt', 'iv', 'ct', 'payloadHash', 'updated'].every((key) => typeof envelope?.[key] === 'string' && envelope[key])
      || !Number.isFinite(Date.parse(envelope.updated))) {
    throw new Error('课表文件不完整');
  }
  if (Date.parse(envelope.updated) < Date.parse(previousUpdated)) {
    throw new Error('服务器上的课表比本机旧，请稍后重试');
  }
  const schedule = await decryptEnvelope(envelope, passphrase);
  if (!Array.isArray(schedule?.periods) || !Array.isArray(schedule.courses)) {
    throw new Error('课表内容不完整');
  }
  return { schedule, meta: { updated: envelope.updated, payloadHash: envelope.payloadHash } };
}

/** 手动与自动同步共用。所有来源都是网络请求，失败交给界面报告。 */
export async function downloadSchedule(passphrase, { android, previousUpdated, onBackup } = {}) {
  const url = android ? PAGES_URL : LOCAL_URL;
  try {
    const data = await readSchedule(await fetchEnvelope(url), passphrase, previousUpdated);
    return { ...data, source: 'primary' };
  } catch (error) {
    if (!android || error.name === 'OperationError') throw error;
    onBackup?.();
    const data = await readSchedule(await fetchEnvelope(RAW_URL), passphrase, previousUpdated);
    return { ...data, source: 'backup' };
  }
}

/** 保留离线解锁。旧快照解不开时，允许用新口令读取线上数据。 */
export async function unlockSchedule(passphrase, { android, previousUpdated } = {}) {
  const bundleFirst = android && !previousUpdated;
  if (bundleFirst) {
    try {
      const data = await readSchedule(await fetchEnvelope(LOCAL_URL), passphrase);
      return { ...data, source: 'bundle' };
    } catch { /* 安装包可能使用旧口令，继续尝试线上数据。 */ }
  }
  try {
    return await downloadSchedule(passphrase, { android, previousUpdated });
  } catch (error) {
    if (bundleFirst || error.name === 'OperationError') throw error;
    let envelope;
    try {
      if (android) envelope = await fetchEnvelope(LOCAL_URL);
      else envelope = await (await globalThis.caches?.match(LOCAL_URL))?.json();
    } catch { /* 无法读取离线文件时，保留原来的联网失败原因。 */ }
    if (!envelope) throw error;
    const data = await readSchedule(envelope, passphrase, previousUpdated);
    return { ...data, source: 'offline' };
  }
}
