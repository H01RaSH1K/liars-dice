import { getData, setData, mergeData, getSettings, saveSettings } from './store.js?v=8';

const FILE = 'liars-dice-data.json';
const API = 'https://api.github.com/gists';

function headers(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
}

async function gh(url, token, init = {}) {
  let res;
  try {
    res = await fetch(url, { ...init, headers: { ...headers(token), ...(init.headers || {}) }, cache: 'no-store' });
  } catch {
    throw new Error('нет связи с GitHub');
  }
  if (res.status === 401) throw new Error('GitHub не принял токен');
  if (res.status === 404) throw new Error('gist не найден или у токена нет права gist');
  if (!res.ok) throw new Error(`GitHub ответил ${res.status}`);
  return res.json();
}

async function findGist(token) {
  for (let page = 1; page <= 5; page++) {
    const list = await gh(`${API}?per_page=100&page=${page}`, token);
    const hit = list.find(g => g.files && g.files[FILE]);
    if (hit) return hit.id;
    if (list.length < 100) break;
  }
  return null;
}

async function readGist(token, id) {
  const g = await gh(`${API}/${id}`, token);
  const f = g.files?.[FILE];
  if (!f) return { rounds: [], calls: [] };
  let text = f.content;
  if (f.truncated) {
    const raw = await fetch(f.raw_url, { cache: 'no-store' });
    text = await raw.text();
  }
  try { return JSON.parse(text); } catch { return { rounds: [], calls: [] }; }
}

async function writeGist(token, id, payload) {
  await gh(`${API}/${id}`, token, { method: 'PATCH', body: JSON.stringify({ files: { [FILE]: { content: JSON.stringify(payload) } } }) });
}

async function createGist(token, payload) {
  const g = await gh(API, token, {
    method: 'POST',
    body: JSON.stringify({ description: 'Кости лжеца: статистика игроков и кэша', public: false, files: { [FILE]: { content: JSON.stringify(payload) } } }),
  });
  return g.id;
}

let running = null;

export function sync() {
  if (!running) running = doSync().finally(() => { running = null; });
  return running;
}

async function doSync() {
  const s = getSettings();
  if (!s.ghToken) return { skipped: true };
  let id = s.gistId;
  let created = false;
  if (!id) {
    id = await findGist(s.ghToken);
    if (!id) {
      id = await createGist(s.ghToken, getData());
      created = true;
    }
    saveSettings({ ...getSettings(), gistId: id });
  }
  if (!created) {
    const remote = await readGist(s.ghToken, id);
    const merged = mergeData(remote, getData());
    setData(merged);
    await writeGist(s.ghToken, id, merged);
  }
  const d = getData();
  return { ok: true, gistId: id, created, rounds: d.rounds.length, calls: d.calls.length };
}
