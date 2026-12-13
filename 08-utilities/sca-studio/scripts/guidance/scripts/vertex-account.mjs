import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
const CONN_DIR=path.join(process.env.DATA_DIR || '/data','connection');
export { loadVertexServiceAccountOnly, getVertexToken };
function loadVertexServiceAccountOnly() {
  const keyPath = path.join(CONN_DIR, '.studio-key');
  const encPath = path.join(CONN_DIR, 'api-keys.enc');
  if (!fs.existsSync(keyPath) || !fs.existsSync(encPath)) {
    throw Error(`Missing encrypted credentials in ${CONN_DIR}`);
  }
  const key = fs.readFileSync(keyPath);
  if (key.length !== 32) throw Error('Invalid .studio-key length.');
  const raw = fs.readFileSync(encPath);
  if (raw.length < 29) throw Error('Corrupt keys.enc.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  const stored = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
  let sa = stored?.vertexServiceAccount;
  if (!sa) throw Error('No vertexServiceAccount saved in keys.enc (refusing to use any API key).');
  if (typeof sa === 'string') sa = JSON.parse(sa);
  if (sa.type && sa.type !== 'service_account') throw Error('Expected GCP service_account JSON.');
  const project_id = String(sa.project_id || '').trim();
  const client_email = String(sa.client_email || '').trim();
  const private_key = String(sa.private_key || '').replace(/\\n/g, '\n').trim();
  const token_uri = String(sa.token_uri || 'https://oauth2.googleapis.com/token').trim();
  if (!project_id || !client_email || !private_key.includes('PRIVATE KEY')) {
    throw Error('Incomplete GCP service account fields.');
  }
  return { project_id, client_email, private_key, token_uri };
}

let tokenCache = null;
async function getVertexToken(sa, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && tokenCache && tokenCache.email === sa.client_email && tokenCache.expiresAt - now > 300000) {
    return tokenCache.token;
  }
  const b64u = b => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const iat = Math.floor(now / 1000);
  const header = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64u(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: sa.token_uri,
    iat,
    exp: iat + 3600,
  }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const assertion = `${header}.${claim}.${b64u(signer.sign(sa.private_key))}`;
  const res = await fetch(sa.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw Error(`GCP OAuth failed (${res.status}): ${json.error_description || json.error || 'unknown'}`);
  }
  tokenCache = { token: json.access_token, email: sa.client_email, expiresAt: now + Math.max(600, Number(json.expires_in || 3600)) * 1000 };
  return tokenCache.token;
}
