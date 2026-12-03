export const BOT_USERNAME = "avelio_premium_bot";
export const CART_LIMIT = 150;
export const CART_STORAGE_KEY = "cart";
export const CART_STORAGE_MAX = 4096;

const CODE_PATTERN = /^[A-Za-z]+-[0-9]+$/;
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const START_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// Два массива по 150 кодов длиной до 10 дают JSON не длиннее 3920 знаков.
// Ограничение относится только к состоянию корзины, не к каталогу.
const CART_CODE_MAX = 10;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function canonicalCode(code) {
  return typeof code === "string" && CODE_PATTERN.test(code)
    ? code.toUpperCase()
    : null;
}

function validId(id) {
  return typeof id === "string" && ID_PATTERN.test(id);
}

export function normalize(text) {
  if (typeof text !== "string") return "";

  return text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/([0-9])\s*[×хx]\s*(?=[0-9])/g, "$1 ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function createCatalog(json) {
  function check(condition, message) {
    if (!condition) throw new TypeError(`catalog.json: ${message}`);
  }

  check(isRecord(json), "ожидается объект");
  check(isText(json.v), "v: ожидается непустая строка");
  check(Array.isArray(json.rooms), "rooms: ожидается массив");
  check(Array.isArray(json.sections), "sections: ожидается массив");
  check(isRecord(json.items), "items: ожидается объект");

  const items = Object.create(null);

  for (const [code, item] of Object.entries(json.items)) {
    check(
      canonicalCode(code) === code,
      `items.${code}: ожидается код вида PL-001 в верхнем регистре`,
    );
    check(isRecord(item), `items.${code}: ожидается объект`);
    check(isText(item.n), `items.${code}.n: ожидается непустая строка`);

    for (const field of ["s", "d"]) {
      check(
        !Object.prototype.hasOwnProperty.call(item, field)
          || typeof item[field] === "string",
        `items.${code}.${field}: ожидается строка`,
      );
    }

    for (const field of ["p", "tw", "th"]) {
      check(
        Number.isSafeInteger(item[field]) && item[field] > 0,
        `items.${code}.${field}: ожидается положительное целое число`,
      );
    }

    check(isText(item.v), `items.${code}.v: ожидается непустая строка`);
    items[code] = Object.freeze({ ...item });
  }

  const sectionsById = new Map();
  const sectionsByCode = new Map();
  const orderedCodes = [];

  const sections = json.sections.map((source, position) => {
    const path = `sections[${position}]`;
    check(isRecord(source), `${path}: ожидается объект`);
    check(validId(source.id), `${path}.id: недопустимый идентификатор`);
    check(!sectionsById.has(source.id), `${path}: повтор раздела ${source.id}`);
    check(isText(source.name), `${path}.name: ожидается непустая строка`);
    check(Array.isArray(source.items), `${path}.items: ожидается массив`);

    const section = Object.freeze({
      id: source.id,
      name: source.name,
      items: Object.freeze([...source.items]),
    });

    for (const code of section.items) {
      check(
        typeof code === "string"
          && Object.prototype.hasOwnProperty.call(items, code),
        `${path}.items: неизвестный код ${String(code)}`,
      );
      check(!sectionsByCode.has(code), `${path}.items: повтор вещи ${code}`);
      sectionsByCode.set(code, section);
      orderedCodes.push(code);
    }

    sectionsById.set(section.id, section);
    return section;
  });

  for (const code of Object.keys(items)) {
    check(sectionsByCode.has(code), `items.${code}: вещь не включена в раздел`);
  }

  const roomsById = new Map();
  const rooms = json.rooms.map((source, position) => {
    const path = `rooms[${position}]`;
    check(isRecord(source), `${path}: ожидается объект`);
    check(
      validId(source.id) && source.id !== "all",
      `${path}.id: недопустимый или зарезервированный идентификатор`,
    );
    check(!roomsById.has(source.id), `${path}: повтор комнаты ${source.id}`);
    check(isText(source.name), `${path}.name: ожидается непустая строка`);
    check(Array.isArray(source.sections), `${path}.sections: ожидается массив`);

    const seen = new Set();
    for (const id of source.sections) {
      check(sectionsById.has(id), `${path}.sections: неизвестный раздел ${id}`);
      check(!seen.has(id), `${path}.sections: повтор раздела ${id}`);
      seen.add(id);
    }

    const room = Object.freeze({
      id: source.id,
      name: source.name,
      sections: Object.freeze([...source.sections]),
    });
    roomsById.set(room.id, room);
    return room;
  });

  Object.freeze(items);
  Object.freeze(sections);
  Object.freeze(rooms);

  return Object.freeze({
    rooms,
    sections,
    items,

    sectionById(id) {
      return sectionsById.get(id);
    },

    itemByCode(code) {
      return items[canonicalCode(code)];
    },

    sectionOfItem(code) {
      return sectionsByCode.get(canonicalCode(code));
    },

    roomSections(roomId) {
      const room = roomsById.get(roomId);
      return room
        ? room.sections.map((id) => sectionsById.get(id))
        : [...sections];
    },

    // Как sections[].items и search(): возвращает коды, а не метаданные.
    itemsOfSection(id) {
      return [...(sectionsById.get(id)?.items ?? [])];
    },

    allCodes() {
      return [...orderedCodes];
    },
  });
}

function words(text) {
  const value = normalize(text);
  return value ? [...new Set(value.split(" "))] : [];
}

// Не отрезаем произвольные две буквы: «столы» -> «стол», не «сто».
// Корень остаётся длиной не менее четырёх букв.
function wordStem(word) {
  if (word.length < 5 || !/^[а-я]+$/.test(word)) return word;
  const stem = word.replace(
    /(?:ый|ий|ой|ая|яя|ое|ее|ые|ие|ов|ев|ам|ям|ах|ях|ом|ем|ую|юю|ья|[аеиоуыэюяь])$/,
    "",
  );
  return stem.length >= 4 ? stem : word;
}

function matchesWord(field, term) {
  return field.some(
    (word) => word.startsWith(term.text) || word.startsWith(term.stem),
  );
}

function matchesRoomWord(field, term) {
  return field.some(
    (word) => word.stem === term.stem
      || (term.text.length >= word.stem.length
        && word.text.startsWith(term.text)),
  );
}

// Строковое представление целого избегает потери точности длинных номеров.
function numberKey(digits) {
  return digits.replace(/^0+/, "") || "0";
}

export function buildSearchIndex(catalog) {
  const roomNames = new Map();
  const prepositions = new Set([
    "к", "ко", "для", "под", "подо", "у", "с", "со", "в", "во", "на",
    "из", "без", "от", "при", "о", "об", "по", "над", "за",
  ]);

  for (const room of catalog.rooms) {
    for (const id of room.sections) {
      if (!roomNames.has(id)) roomNames.set(id, []);
      roomNames.get(id).push(room.name);
    }
  }

  const roomWords = new Map();
  const emptyRoomWords = Object.freeze([]);

  for (const [id, names] of roomNames) {
    roomWords.set(id, Object.freeze(
      words(names.join(" ")).map((text) => Object.freeze({
        text,
        stem: wordStem(text),
      })),
    ));
  }

  const entries = catalog.allCodes().map((code) => {
    const item = catalog.itemByCode(code);
    const section = catalog.sectionOfItem(code);
    const [prefix, digits] = code.split("-");
    const dimensions = (item.s ?? "").match(/[0-9]+(?:[.,][0-9]+)?/g) ?? [];
    const normalizedName = normalize(item.n);
    const nameTokens = normalizedName ? normalizedName.split(" ") : [];
    const firstPreposition = nameTokens.findIndex((word) => prepositions.has(word));
    const name = Object.freeze([...new Set(nameTokens)]);
    // Границу определяем до удаления повторов, сохраняя позиции слов.
    const mainName = firstPreposition < 0
      ? name
      : Object.freeze([...new Set(nameTokens.slice(0, firstPreposition))]);

    return Object.freeze({
      code,
      prefix: prefix.toLowerCase(),
      number: numberKey(digits),
      name,
      mainName,
      context: Object.freeze(words(section.name)),
      rooms: roomWords.get(section.id) ?? emptyRoomWords,
      description: Object.freeze(words(item.d)),
      dimensions: Object.freeze(
        dimensions.map((value) => Number(value.replace(",", "."))),
      ),
    });
  });

  return Object.freeze({ entries: Object.freeze(entries) });
}

function queryTerms(query) {
  const text = normalize(query);
  if (!text) return [];

  const tokens = text.split(" ");
  const terms = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const compact = /^([a-z]+)([0-9]+)$/.exec(token);

    if (compact) {
      terms.push({
        kind: "code",
        prefix: compact[1],
        number: numberKey(compact[2]),
      });
    } else if (/^[a-z]+$/.test(token) && /^[0-9]+$/.test(tokens[i + 1] ?? "")) {
      terms.push({
        kind: "code",
        prefix: token,
        number: numberKey(tokens[i + 1]),
      });
      i += 1;
    } else if (/^[0-9]+$/.test(token)) {
      terms.push({
        kind: "number",
        number: numberKey(token),
        value: Number(token),
      });
    } else {
      terms.push({ kind: "word", text: token, stem: wordStem(token) });
    }
  }

  return terms;
}

function termRank(entry, term) {
  if (term.kind === "code") {
    return entry.prefix === term.prefix && entry.number === term.number
      ? 1
      : -1;
  }

  if (term.kind === "number") {
    if (entry.number === term.number) return 1;
    if (
      Number.isFinite(term.value)
      && term.value >= 30
      && entry.dimensions.some((value) => Math.abs(value - term.value) <= 5)
    ) {
      return 5;
    }
    return -1;
  }

  if (/^[a-z]+$/.test(term.text) && entry.prefix.startsWith(term.text)) return 1;
  if (matchesWord(entry.name, term)) return 2;
  if (
    matchesWord(entry.context, term)
    || matchesRoomWord(entry.rooms, term)
  ) {
    return 3;
  }
  if (matchesWord(entry.description, term)) return 4;
  return -1;
}

export function search(index, query, { limit } = {}) {
  if (typeof query !== "string") return [];
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) {
    throw new RangeError("search: limit должен быть неотрицательным целым числом");
  }
  if (limit === 0) return [];

  const terms = queryTerms(query);
  if (terms.length === 0) return [];

  const exactCode = canonicalCode(query.trim());
  // Две группы с прежними рангами: обычные и зависимые совпадения.
  const buckets = Array.from({ length: 12 }, () => []);

  for (const entry of index.entries) {
    let rank = 0;
    let matched = true;
    let dependent = false;

    for (const term of terms) {
      const current = termRank(entry, term);
      if (current < 0) {
        matched = false;
        break;
      }

      // Ранг 2 означает совпадение слова в названии. Если оно есть
      // и в главной части, зависимым такое совпадение не считаем.
      if (
        current === 2
        && entry.mainName !== entry.name
        && !matchesWord(entry.mainName, term)
      ) {
        dependent = true;
      }

      // Для запроса с И ранг определяется самым слабым обязательным
      // совпадением: «диван 220» по размеру слабее совпадения обоих слов в имени.
      rank = Math.max(rank, current);
    }

    if (matched) {
      const bucket = entry.code === exactCode ? 0 : rank + (dependent ? 6 : 0);
      buckets[bucket].push(entry.code);
    }
  }

  const result = buckets.flat();
  return limit === undefined ? result : result.slice(0, limit);
}

export function parseRoute(hash) {
  const home = { view: "home" };
  if (typeof hash !== "string" || hash === "" || hash === "#" || hash === "#/") {
    return home;
  }

  const path = hash.startsWith("#") ? hash.slice(1) : hash;
  if (path === "/") return home;
  if (path === "/cart") return { view: "cart" };

  const match = /^\/([rsiq])\/([^/]*)$/.exec(path);
  if (!match) return home;

  let value;
  try {
    value = decodeURIComponent(match[2]);
  } catch {
    return home;
  }

  switch (match[1]) {
    case "r":
      return validId(value) ? { view: "room", room: value } : home;
    case "s": {
      // Фильтр раздела — после «?»: #/s/sofas?c=blue,grey&w=180-220&k=corner.
      const at = value.indexOf("?");
      const section = at < 0 ? value : value.slice(0, at);
      if (!validId(section)) return home;
      const filters = parseFilters(at < 0 ? "" : value.slice(at + 1));
      return filterCount(filters) > 0
        ? { view: "section", section, filters }
        : { view: "section", section };
    }
    case "i": {
      const code = canonicalCode(value);
      return code ? { view: "item", code } : home;
    }
    case "q":
      return { view: "search", q: value };
    default:
      return home;
  }
}

export function formatRoute(route) {
  if (!isRecord(route)) return "#/";

  switch (route.view) {
    case "home":
      return "#/";
    case "cart":
      return "#/cart";
    case "room":
      return validId(route.room) ? `#/r/${route.room}` : "#/";
    case "section": {
      if (!validId(route.section)) return "#/";
      const filters = formatFilters(route.filters);
      return filters ? `#/s/${route.section}?${filters}` : `#/s/${route.section}`;
    }
    case "item": {
      const code = canonicalCode(route.code);
      return code ? `#/i/${code}` : "#/";
    }
    case "search":
      if (typeof route.q !== "string") return "#/";
      try {
        return `#/q/${encodeURIComponent(route.q)}`;
      } catch {
        return "#/";
      }
    default:
      return "#/";
  }
}

export function routeFromStartParam(param) {
  if (typeof param !== "string" || !START_PATTERN.test(param)) return null;
  if (param === "cart") return { view: "cart" };

  const directCode = canonicalCode(param);
  if (directCode) return { view: "item", code: directCode };

  const kind = param.slice(0, 2);
  const value = param.slice(2);

  if (kind === "i_") {
    const code = canonicalCode(value);
    return code ? { view: "item", code } : null;
  }
  if (kind === "s_" && validId(value)) {
    return { view: "section", section: value };
  }
  if (kind === "r_" && validId(value)) {
    return { view: "room", room: value };
  }
  return null;
}

export function botStartLink(kind, code) {
  let param;

  if (kind === "pick") {
    param = "pick";
  } else if (kind === "price") {
    const canonical = canonicalCode(code);
    if (!canonical) return null;
    param = `price_${canonical}`;
  } else {
    return null;
  }

  return START_PATTERN.test(param)
    ? `https://t.me/${BOT_USERNAME}?start=${param}`
    : null;
}

function imageParts(code, item) {
  const canonical = canonicalCode(code);
  if (!canonical || !isRecord(item) || !isText(item.v)) return null;
  try {
    return { code: canonical, version: encodeURIComponent(item.v) };
  } catch {
    return null;
  }
}

export function thumbUrl(code, item) {
  const parts = imageParts(code, item);
  return parts ? `img/t/${parts.code}.webp?v=${parts.version}` : null;
}

export function photoUrl(code, item, n) {
  const parts = imageParts(code, item);
  if (
    !parts
    || !Number.isSafeInteger(item.p)
    || item.p < 1
    || !Number.isSafeInteger(n)
    || n < 1
    || n > item.p
  ) {
    return null;
  }
  return `img/p/${parts.code}/${n}.webp?v=${parts.version}`;
}

export function pageSlice(list, page, size) {
  if (
    !Array.isArray(list)
    || !Number.isSafeInteger(page)
    || page < 0
    || !Number.isSafeInteger(size)
    || size < 1
  ) {
    return [];
  }

  const start = page * size;
  if (!Number.isSafeInteger(start) || start >= list.length) return [];
  return list.slice(start, start + size);
}

export function plural(n, one, few, many) {
  if (typeof n !== "number" || !Number.isFinite(n)) return many;
  const value = Math.abs(n);
  if (!Number.isInteger(value)) return many;

  const lastTwo = value % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  const last = value % 10;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

function cartCode(code) {
  const canonical = canonicalCode(code);
  return canonical && canonical.length <= CART_CODE_MAX ? canonical : null;
}

export function emptyCart() {
  return { items: [], sent: [] };
}

export function normalizeCart(state) {
  if (
    !isRecord(state)
    || !Array.isArray(state.items)
    || !Array.isArray(state.sent)
  ) {
    return emptyCart();
  }

  const items = new Set();
  for (const value of state.items) {
    const code = cartCode(value);
    if (code) items.add(code);
    if (items.size === CART_LIMIT) break;
  }

  const sent = new Set();
  for (const value of state.sent) {
    const code = cartCode(value);
    if (code && items.has(code)) sent.add(code);
  }

  return { items: [...items], sent: [...sent] };
}

export function cartHas(state, code) {
  const canonical = cartCode(code);
  return canonical !== null && normalizeCart(state).items.includes(canonical);
}

export function cartAdd(state, code) {
  const cart = normalizeCart(state);
  const canonical = cartCode(code);
  if (
    canonical
    && cart.items.length < CART_LIMIT
    && !cart.items.includes(canonical)
  ) {
    cart.items.push(canonical);
  }
  return cart;
}

export function cartRemove(state, code) {
  const cart = normalizeCart(state);
  const canonical = cartCode(code);
  return {
    items: cart.items.filter((value) => value !== canonical),
    sent: cart.sent.filter((value) => value !== canonical),
  };
}

export function cartPending(state) {
  const cart = normalizeCart(state);
  const sent = new Set(cart.sent);
  return cart.items.filter((code) => !sent.has(code));
}

export function cartMarkSent(state, codes) {
  const cart = normalizeCart(state);
  if (!Array.isArray(codes)) return cart;

  const items = new Set(cart.items);
  const sent = new Set(cart.sent);
  for (const value of codes) {
    const code = cartCode(value);
    if (code && items.has(code)) sent.add(code);
  }
  return { items: cart.items, sent: [...sent] };
}

export function cartResetSent(state) {
  const cart = normalizeCart(state);
  return { items: cart.items, sent: [] };
}

export function serializeCart(state) {
  const cart = normalizeCart(state);
  return JSON.stringify({ v: 1, i: cart.items, s: cart.sent });
}

export function parseCart(text) {
  if (typeof text !== "string") return emptyCart();

  try {
    const value = JSON.parse(text);
    if (
      !isRecord(value)
      || value.v !== 1
      || !Array.isArray(value.i)
      || !Array.isArray(value.s)
    ) {
      return emptyCart();
    }
    return normalizeCart({ items: value.i, sent: value.s });
  } catch {
    return emptyCart();
  }
}

export function cartStartParam(codes) {
  if (!Array.isArray(codes) || codes.length === 0) return null;

  const unique = new Set();
  for (const value of codes) {
    const code = canonicalCode(value);
    // Любой код должен допускать отправку отдельной частью price_.
    if (!code || !START_PATTERN.test(`price_${code}`)) return null;
    unique.add(code);
  }

  const ordered = [...unique];
  if (!/^[A-Z]+-[0-9]{3}$/.test(ordered[0])) {
    return { param: `price_${ordered[0]}`, taken: [ordered[0]] };
  }

  const groups = new Map();
  const taken = [];
  let length = "cart_".length;

  for (const code of ordered) {
    const match = /^([A-Z]+)-([0-9]{3})$/.exec(code);
    if (!match) continue;

    const [, prefix, digits] = match;
    const extra = groups.has(prefix)
      ? digits.length
      : prefix.length + digits.length + (groups.size > 0 ? 1 : 0);
    if (length + extra > 64) continue;

    groups.set(prefix, (groups.get(prefix) ?? "") + digits);
    taken.push(code);
    length += extra;
  }

  if (taken.length === 0) return null;
  if (taken.length === 1) {
    return { param: `price_${taken[0]}`, taken };
  }

  const param = `cart_${[...groups]
    .map(([prefix, digits]) => prefix + digits)
    .join("-")}`;
  return START_PATTERN.test(param) ? { param, taken } : null;
}

export function cartBotLink(codes) {
  const part = cartStartParam(codes);
  return part
    ? {
      url: `https://t.me/${BOT_USERNAME}?start=${part.param}`,
      taken: part.taken,
    }
    : null;
}

export function parseCartParam(param) {
  if (
    typeof param !== "string"
    || !START_PATTERN.test(param)
    || !param.startsWith("cart_")
  ) {
    return null;
  }

  const codes = new Set();
  for (const group of param.slice(5).split("-")) {
    const match = /^([A-Z]+)((?:[0-9]{3})+)$/.exec(group);
    if (!match || match[0] !== group) return null;

    const [, prefix, digits] = match;
    for (let i = 0; i < digits.length; i += 3) {
      codes.add(`${prefix}-${digits.slice(i, i + 3)}`);
    }
  }
  return [...codes];
}

// Отметки для бота (решение владельца 13.11): открыл мини-приложение, сколько смотрел,
// какие товары — строка в карточке клиента и пункт в сводке дня. Адрес — https-прокси
// на сервере бота (путь /miniapp/events); пустая строка — отметки не шлются.
export const EVENTS_URL = "https://avelio.srv2045356.hstgr.cloud/miniapp/events";

const TRACK_CODE = /^[A-Z]+-[0-9]+$/;
const TRACK_MAX_ITEMS = 100;

// Сеанс шлётся целиком: время на экране и все открытые товары. Бот хранит больший счёт,
// поэтому потерянная или запоздавшая отметка ничего не портит.
export function createTracker({
  url,
  initData,
  send,
  now = () => Date.now(),
  visible = () => true,
  random = Math.random,
  debounceMs = 2000,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  if (typeof url !== "string" || !url.startsWith("https://")) return null;
  if (typeof initData !== "string" || !initData || typeof send !== "function") return null;

  const session = `${now().toString(36)}-${random().toString(36).slice(2, 12)}`
    .replace(/[^A-Za-z0-9_-]/g, "")
    .padEnd(8, "0")
    .slice(0, 64);
  const items = [];
  let shownMs = 0;
  let shownSince = visible() ? now() : null;
  let lastKey = null;
  let timer = 0;

  const seconds = () => Math.floor(
    (shownMs + (shownSince === null ? 0 : Math.max(0, now() - shownSince))) / 1000,
  );

  function flush() {
    if (timer) clearTimer(timer);
    timer = 0;
    const t = seconds();
    const key = `${t}|${items.length}`;
    if (key === lastKey) return false;
    lastKey = key;
    try {
      send(url, JSON.stringify({ d: initData, s: session, t, i: items }));
    } catch {
      // Отметка не важнее каталога: сбой отправки не мешает работе.
    }
    return true;
  }

  return {
    session,
    seconds,
    open: flush,
    item(code) {
      if (typeof code !== "string" || !TRACK_CODE.test(code)) return;
      if (items.includes(code) || items.length >= TRACK_MAX_ITEMS) return;
      items.push(code);
      if (!timer) timer = setTimer(flush, debounceMs);
    },
    hide() {
      if (shownSince !== null) {
        shownMs += Math.max(0, now() - shownSince);
        shownSince = null;
      }
      return flush();
    },
    show() {
      if (shownSince === null) shownSince = now();
    },
    tick() {
      return shownSince === null ? false : flush();
    },
  };
}

// text/plain — простой запрос без предварительного CORS; sendBeacon доходит и при закрытии.
export function beaconSend(url, body, env = globalThis) {
  try {
    const blob = new env.Blob([body], { type: "text/plain;charset=UTF-8" });
    if (env.navigator?.sendBeacon?.(url, blob)) return true;
  } catch {
    // Нет sendBeacon — пробуем fetch.
  }
  try {
    env.fetch?.(url, { method: "POST", body, keepalive: true, credentials: "omit" })
      ?.catch?.(() => {});
    return true;
  } catch {
    return false;
  }
}

// ——— Фильтры раздела: цвет, ширина, вид. Данные — data/facets.json (собирает build/facets.py):
// { v, items: { КОД: { c: ["beige"], w: 220, k: "corner" } } }. Нет файла или он битый — фильтров нет.

export const COLOR_IDS = Object.freeze([
  "white", "beige", "grey", "black", "brown", "green", "blue", "pink", "red", "yellow",
]);
const KIND_PATTERN = /^[a-z]{2,20}$/;
const WIDTH_PATTERN = /^(\d{1,4})?-(\d{1,4})?$/;

export function emptyFilters() {
  return { c: [], w: null, k: [] };
}

function parseWidth(text) {
  const match = typeof text === "string" ? WIDTH_PATTERN.exec(text) : null;
  if (!match || (match[1] === undefined && match[2] === undefined)) return null;
  const lo = match[1] === undefined ? null : Number(match[1]);
  const hi = match[2] === undefined ? null : Number(match[2]);
  return lo !== null && hi !== null && lo >= hi ? null : { lo, hi };
}

function widthId({ lo, hi }) {
  return `${lo ?? ""}-${hi ?? ""}`;
}

/** Чистый фильтр: известные цвета в порядке COLOR_IDS, виды по алфавиту, ширина — «от-до» в см. */
export function normalizeFilters(filters) {
  const result = emptyFilters();
  if (!isRecord(filters)) return result;
  if (Array.isArray(filters.c)) result.c = COLOR_IDS.filter((id) => filters.c.includes(id));
  if (Array.isArray(filters.k)) {
    result.k = [...new Set(filters.k.filter((kind) => typeof kind === "string" && KIND_PATTERN.test(kind)))].sort();
  }
  const width = parseWidth(filters.w);
  if (width) result.w = widthId(width);
  return result;
}

export function parseFilters(text) {
  const raw = emptyFilters();
  if (typeof text !== "string") return raw;
  for (const part of text.split("&")) {
    const at = part.indexOf("=");
    if (at < 1) continue;
    const key = part.slice(0, at);
    const values = part.slice(at + 1).split(",").filter(Boolean);
    if (key === "c" || key === "k") raw[key] = values;
    else if (key === "w" && values.length === 1) raw.w = values[0];
  }
  return normalizeFilters(raw);
}

export function formatFilters(filters) {
  const clean = normalizeFilters(filters);
  const parts = [];
  if (clean.c.length) parts.push(`c=${clean.c.join(",")}`);
  if (clean.w) parts.push(`w=${clean.w}`);
  if (clean.k.length) parts.push(`k=${clean.k.join(",")}`);
  return parts.join("&");
}

export function filterCount(filters) {
  const clean = normalizeFilters(filters);
  return clean.c.length + (clean.w ? 1 : 0) + clean.k.length;
}

/** Map код → { c, w, k } только для вещей каталога; null — файла нет или он пустой/битый. */
export function createFacets(json, catalog) {
  if (!isRecord(json) || !isRecord(json.items)) return null;
  const result = new Map();
  for (const [raw, record] of Object.entries(json.items)) {
    const code = canonicalCode(raw);
    if (!code || !catalog.itemByCode(code) || !isRecord(record)) continue;
    const c = Array.isArray(record.c) ? COLOR_IDS.filter((id) => record.c.includes(id)) : [];
    if (Array.isArray(record.c) && record.c[0] && c.includes(record.c[0])) {
      c.splice(c.indexOf(record.c[0]), 1);
      c.unshift(record.c[0]); // главный цвет — первым, как в файле
    }
    const w = Number.isInteger(record.w) && record.w > 0 && record.w < 10000 ? record.w : null;
    const k = typeof record.k === "string" && KIND_PATTERN.test(record.k) ? record.k : null;
    result.set(code, Object.freeze({ c: Object.freeze(c), w, k }));
  }
  return result.size > 0 ? result : null;
}

function niceWidth(value) {
  const step = value >= 100 ? 10 : 5;
  return Math.round(value / step) * step;
}

/** Диапазоны ширины по самим вещам раздела: 3–4 куска примерно поровну, границы круглые. */
export function widthRanges(widths) {
  const sorted = widths.filter((w) => Number.isFinite(w)).sort((a, b) => a - b);
  if (sorted.length < 8) return [];
  const parts = sorted.length >= 24 ? 4 : 3;
  const bounds = [];
  for (let i = 1; i < parts; i += 1) {
    const bound = niceWidth(sorted[Math.floor((sorted.length * i) / parts)]);
    if (bound > sorted[0] && bound <= sorted[sorted.length - 1] && !(bound <= bounds.at(-1))) {
      bounds.push(bound);
    }
  }
  if (bounds.length === 0) return [];
  const ranges = [];
  let lo = null;
  for (const hi of bounds) {
    ranges.push({ id: widthId({ lo, hi }), lo, hi });
    lo = hi;
  }
  ranges.push({ id: widthId({ lo, hi: null }), lo, hi: null });
  return ranges;
}

function inWidth(width, id) {
  const range = parseWidth(id);
  return range !== null && width !== null
    && (range.lo === null || width >= range.lo)
    && (range.hi === null || width < range.hi);
}

function matchesFilters(record, filters, skip) {
  if (skip !== "c" && filters.c.length && !(record?.c ?? []).some((id) => filters.c.includes(id))) return false;
  if (skip !== "w" && filters.w && !inWidth(record?.w ?? null, filters.w)) return false;
  if (skip !== "k" && filters.k.length && !filters.k.includes(record?.k)) return false;
  return true;
}

/** Вещи раздела под фильтром; noWidth — сколько скрыто только из-за того, что у вещи нет размера. */
export function applyFilters(codes, facets, filters) {
  const clean = normalizeFilters(filters);
  if (!facets || filterCount(clean) === 0) return { codes: [...codes], noWidth: 0 };
  const shown = codes.filter((code) => matchesFilters(facets.get(code), clean));
  const noWidth = clean.w
    ? codes.filter((code) => (facets.get(code)?.w ?? null) === null && matchesFilters(facets.get(code), clean, "w")).length
    : 0;
  return { codes: shown, noWidth };
}

/**
 * Варианты для листа фильтров: всё, что есть в разделе, и сколько вещей даст каждый вариант
 * при остальных выбранных фильтрах (0 — выбрать нельзя). Вид — только если в разделе их 2+.
 */
export function facetOptions(codes, facets, filters) {
  const clean = normalizeFilters(filters);
  const records = facets ? codes.map((code) => facets.get(code)) : [];
  const colors = new Map();
  const kinds = new Map();
  const ranges = widthRanges(records.map((record) => record?.w ?? null).filter((w) => w !== null));
  const widthCounts = new Map(ranges.map((range) => [range.id, 0]));

  for (const record of records) {
    if (!record) continue;
    for (const id of record.c) {
      if (!colors.has(id)) colors.set(id, 0);
      if (matchesFilters(record, clean, "c")) colors.set(id, colors.get(id) + 1);
    }
    if (record.k) {
      if (!kinds.has(record.k)) kinds.set(record.k, 0);
      if (matchesFilters(record, clean, "k")) kinds.set(record.k, kinds.get(record.k) + 1);
    }
    if (record.w !== null && matchesFilters(record, clean, "w")) {
      const range = ranges.find((item) => inWidth(record.w, item.id));
      if (range) widthCounts.set(range.id, widthCounts.get(range.id) + 1);
    }
  }

  return {
    colors: COLOR_IDS.filter((id) => colors.has(id)).map((id) => ({ id, count: colors.get(id) })),
    widths: ranges.map((range) => ({ ...range, count: widthCounts.get(range.id) })),
    kinds: kinds.size > 1 ? [...kinds].map(([id, count]) => ({ id, count })) : [],
  };
}
