/**
 * 인생마술 정적 페이지 빌드 스크립트
 * 실행: node scripts/build-static.js   (Node 18 이상, 별도 패키지 설치 없음)
 *
 * Firestore(공개 읽기)의 programs / history 컬렉션을 읽어 검색엔진·AI가 JS 없이도 읽을 수 있는
 * 완성된 HTML을 만든다. 관리자 화면에서 프로그램·히스토리를 고친 뒤 이 스크립트를 다시 돌리고 커밋·푸시하면 된다.
 * (브라우저에서는 main.js 가 여전히 Firestore 최신 데이터로 다시 그리므로, 빌드 전에도 화면은 최신으로 보인다.)
 *
 * 만드는 것
 *  - program/index.html          : 카테고리별 카드 (<!-- build:grid-카테고리 --> 사이)
 *  - program/{id}/index.html     : 프로그램 상세 페이지 (scripts/templates/program-detail.html)
 *  - program-detail/index.html   : 예전 주소(?id=) 호환용 — 빌드된 프로그램은 새 주소로 이동, 새로 등록된 프로그램은 JS로 표시
 *  - history/index.html          : 공연 히스토리 카드·페이지 버튼
 *  - 모든 페이지의 <header>·<footer> : partials/header.html·footer.html 내용을 직접 넣음
 *  - sitemap.xml                 : 상세 페이지 포함, lastmod 는 Firestore 수정일·파일 커밋일 기준
 *  - assets/images/generated/    : Firestore에 base64로 저장된 이미지를 파일로 꺼낸 것
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const R = require('../assets/js/program-render.js');

const ROOT = path.join(__dirname, '..');
const SITE = 'https://www.lifemagic.art';
const PROJECT_ID = 'lifemagic-cacf2';
const FIRESTORE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const GENERATED_IMG_DIR = 'assets/images/generated';

// main.js 와 같게 유지할 것
const HISTORY_PAGE_SIZE = 15;      // main.js HISTORY_PAGE_SIZE
const DETAIL_HISTORY_LIMIT = 12;   // main.js renderDetailHistory HISTORY_LIMIT
const CATEGORY_ORDER = ['어린이', '크리스마스', '극장', '행사', '기업', '부가']; // 시즌 순서와 무관한 기본 순서
const CATEGORY_LABELS = {
    '크리스마스': '크리스마스 시즌 공연',
    '어린이': '어린이 프로그램',
    '극장': '극장 프로그램',
    '행사': '행사 / 버스킹 프로그램',
    '기업': '기업 / 기관 프로그램',
    '부가': '부가 프로그램'
};

/* ==========================================================================
   Firestore REST
   ========================================================================== */
function decodeValue(v) {
    if (v == null) return null;
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('nullValue' in v) return null;
    if ('timestampValue' in v) return v.timestampValue;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeValue);
    if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
    return null;
}

function decodeFields(fields) {
    const out = {};
    for (const [k, v] of Object.entries(fields)) out[k] = decodeValue(v);
    return out;
}

async function fetchCollection(name) {
    const docs = [];
    let pageToken = '';
    do {
        const url = `${FIRESTORE}/${name}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Firestore ${name} 읽기 실패: HTTP ${res.status}`);
        const json = await res.json();
        for (const d of json.documents || []) {
            const docId = d.name.split('/').pop();
            docs.push({ ...decodeFields(d.fields || {}), _docId: docId, _updateTime: d.updateTime });
        }
        pageToken = json.nextPageToken || '';
    } while (pageToken);
    return docs;
}

/* ==========================================================================
   Helpers
   ========================================================================== */
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const written = [];
function write(rel, content) {
    const abs = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const prev = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    if (prev !== content) {
        fs.writeFileSync(abs, content);
        written.push(rel);
    }
}

// <!-- build:NAME --> ... <!-- /build:NAME --> 사이를 content 로 바꾼다
function injectBlock(html, name, content) {
    const re = new RegExp(`(<!-- build:${name} -->)[\\s\\S]*?(<!-- /build:${name} -->)`);
    if (!re.test(html)) throw new Error(`마커를 찾을 수 없습니다: build:${name}`);
    return html.replace(re, (_, a, b) => a + content + b);
}

/* ---------- 헤더·푸터 (partials/*.html 을 각 페이지에 직접 넣는다) ---------- */
// 페이지 → 활성 메뉴 (main.js highlightActiveNav 와 같은 규칙. 시즌 페이지·상세 페이지는 JS가 처리)
const PARTIAL_PAGES = {
    'index.html': 'index',
    'about/index.html': 'about',
    'program/index.html': 'program',
    'history/index.html': 'history',
    'inquiry/index.html': 'inquiry',
    'admin/index.html': 'admin',
    'christmas/index.html': ''
};

function indent(text, spaces) {
    const pad = ' '.repeat(spaces);
    return text.replace(/\r\n/g, '\n').trim().split('\n').map(l => (l ? pad + l : l)).join('\n');
}

function inlinePartials(html, activePage) {
    let header = read('partials/header.html');
    if (activePage) {
        header = header.replace(`data-page="${activePage}">`, `data-page="${activePage}" class="active">`);
    }
    const footer = read('partials/footer.html');
    return html
        .replace(/(<header\b[^>]*>)[\s\S]*?(<\/header>)/, (_, a, b) => `${a}\n${indent(header, 8)}\n    ${b}`)
        .replace(/(<footer\b[^>]*>)[\s\S]*?(<\/footer>)/, (m, a, b) => {
            const pad = (/\n( *)<footer\b/.exec(html) || [, '    '])[1];
            return `${a}\n${indent(footer, pad.length + 4)}\n${pad}${b}`;
        });
}

function buildPartials() {
    for (const [rel, active] of Object.entries(PARTIAL_PAGES)) {
        write(rel, inlinePartials(read(rel), active));
    }
}

function fillTemplate(tpl, values) {
    return tpl.replace(/\{\{([A-Z_0-9]+)\}\}/g, (_, key) => {
        if (!(key in values)) throw new Error(`템플릿 값 없음: ${key}`);
        return values[key];
    });
}

// data:image/...;base64 → assets/images/generated/<hash>.<ext> (같은 이미지는 한 번만 저장)
function materializeImage(src) {
    const m = /^data:image\/(jpeg|jpg|png|webp|gif);base64,(.+)$/.exec(src || '');
    if (!m) return src;
    const buf = Buffer.from(m[2], 'base64');
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
    const name = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '.' + ext;
    const rel = `${GENERATED_IMG_DIR}/${name}`;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, buf);
        written.push(rel);
    }
    return '/' + rel;
}

const absUrl = (p) => (/^https?:\/\//.test(p) ? p : SITE + (p.startsWith('/') ? p : '/' + p));
const stripTags = (s) => String(s || '').replace(/<[^>]*>/g, '');

/* ==========================================================================
   Data
   ========================================================================== */
function normalizePrograms(raw) {
    const list = raw.map(p => ({
        ...p,
        id: p._docId,
        docId: p._docId,
        images: (p.images || []).filter(Boolean).map(materializeImage)
    }));
    // main.js 와 같은 정렬: order 오름차순 (같으면 문서 순서 유지)
    list.sort((a, b) => (a.order || 99) - (b.order || 99));
    return list;
}

function normalizeHistory(raw) {
    const list = raw
        .filter(p => !p.hidden)
        .map(p => ({ ...p, image: p.image ? materializeImage(p.image) : '' }));
    // Firestore orderBy('date','desc') 와 같은 순서 (같은 날짜는 문서 이름 내림차순 — 마지막 orderBy 방향을 따름)
    const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
    list.sort((a, b) => cmp(String(b.date), String(a.date)) || cmp(b._docId, a._docId));
    return list;
}

/* ==========================================================================
   Pages
   ========================================================================== */
function buildProgramList(programs) {
    let html = read('program/index.html');
    for (const cat of CATEGORY_ORDER) {
        const items = programs.filter(p => p.category === cat);
        const content = items.length
            ? '\n' + items.map(p => '                ' + R.programCardHtml(p)).join('\n') + '\n            '
            : (cat === '크리스마스' ? '' : `<div class="glass-panel" style="padding:30px; text-align:center; color:var(--color-text-muted); grid-column:1 / -1;">등록된 프로그램이 없습니다.</div>`);
        html = injectBlock(html, `grid-${cat}`, content);
    }
    write('program/index.html', html);
}

function switcherOptions(programs, currentId) {
    return CATEGORY_ORDER
        .filter(cat => programs.some(p => p.category === cat))
        .map(cat => {
            const opts = programs.filter(p => p.category === cat)
                .map(p => `\n                            <option value="${R.esc(p.id)}"${p.id === currentId ? ' selected' : ''}>${R.esc(p.title)}</option>`)
                .join('');
            return `\n                        <optgroup label="${R.esc(cat)}">${opts}\n                        </optgroup>`;
        }).join('');
}

function buildProgramDetails(programs, history) {
    const tpl = read('scripts/templates/program-detail.html');

    for (const prog of programs) {
        const url = `${SITE}${R.programPath(prog)}`;
        const title = `인생마술 | ${prog.title}`;
        const desc = prog.shortDesc || '인생마술 공연 프로그램 상세 정보';
        const images = prog.images || [];

        const target = R.showName(prog.title);
        const posts = history.filter(p => R.showName(p.program) === target).slice(0, DETAIL_HISTORY_LIMIT);
        const historyCards = posts.length
            ? posts.map(p => `\n                <div class="detail-history-card">${R.detailHistoryCardInnerHtml(p, true)}</div>`).join('') + '\n            '
            : `<div class="detail-empty-state">이 공연의 등록된 공연 기록이 아직 없습니다.</div>`;

        const timetable = prog.timetable || [];

        const html = fillTemplate(tpl, {
            TITLE: R.esc(title),
            DESC: R.esc(desc),
            URL: url,
            OG_IMAGE: images.length ? R.esc(absUrl(images[0])) : `${SITE}/assets/images/logo.png`,
            HEAD_EXTRA: '',
            MAIN_ATTR: ` data-program-id="${R.esc(prog.id)}"`,
            HERO_IMG: R.esc(images[0] || '/assets/images/program/program1-1.jpg'),
            HERO_ALT: images.length ? R.esc(prog.title) : '',
            TAG: R.esc(prog.tag || ''),
            H1: R.esc(prog.title),
            SWITCHER_OPTIONS: switcherOptions(programs, prog.id),
            GALLERY_STYLE: images.length > 1 ? '' : ' style="display:none;"',
            GALLERY_ITEMS: images.length > 1
                ? images.map((src, i) => `<div class="detail-gallery-item"><img src="${R.esc(src)}" alt="공연 이미지 ${i + 1}"></div>`).join('')
                : '',
            CONTENT: R.programContentHtml(prog),
            TT_STYLE: timetable.length ? '' : ' style="display:none;"',
            TT_ROWS: timetable.map(row => `<div class="detail-timetable-row">${R.timetableRowHtml(row)}</div>`).join(''),
            HISTORY_ATTR: ` data-history-ids="${R.esc(posts.map(p => p.id).join(','))}"`,
            HISTORY_CARDS: historyCards,
            INQUIRY_HREF: `/inquiry/?program=${R.esc(encodeURIComponent(prog.title))}`
        });
        write(`program/${prog.id}/index.html`, inlinePartials(html, ''));
    }

    // 예전 주소(/program-detail/?id=...) 호환 페이지
    const builtIds = programs.map(p => p.id);
    const redirect = `    <meta name="robots" content="noindex, follow">
    <script>
        // 정적 페이지가 있는 프로그램은 새 주소로 이동, 아직 빌드되지 않은 새 프로그램은 이 페이지에서 JS로 표시
        (function () {
            var built = ${JSON.stringify(builtIds)};
            var id = new URLSearchParams(location.search).get('id');
            if (id && built.indexOf(id) !== -1) location.replace('/program/' + encodeURIComponent(id) + '/' + location.hash);
        })();
    </script>`;
    write('program-detail/index.html', inlinePartials(fillTemplate(tpl, {
        TITLE: '인생마술 | 프로그램 상세',
        DESC: '인생마술 공연 프로그램 상세 정보',
        URL: `${SITE}/program-detail/`,
        OG_IMAGE: `${SITE}/assets/images/logo.png`,
        HEAD_EXTRA: redirect,
        MAIN_ATTR: '',
        HERO_IMG: '/assets/images/program/program1-1.jpg',
        HERO_ALT: '',
        TAG: '',
        H1: '로딩 중...',
        SWITCHER_OPTIONS: '',
        GALLERY_STYLE: ' style="display:none;"',
        GALLERY_ITEMS: '',
        CONTENT: '\n                    <div class="detail-empty-state">공연 소개를 불러오는 중입니다...</div>\n                ',
        TT_STYLE: ' style="display:none;"',
        TT_ROWS: '',
        HISTORY_ATTR: '',
        HISTORY_CARDS: '\n                    <div class="detail-empty-state">관련 공연 기록을 불러오는 중...</div>\n                ',
        INQUIRY_HREF: '/inquiry/'
    }), ''));
}

function buildHistory(history) {
    let html = read('history/index.html');

    // 모든 게시글을 HTML에 넣되, 2페이지 이후는 hidden (JS가 페이지 버튼으로 다시 그린다)
    const cards = history.length
        ? '\n' + history.map((post, i) =>
            `            <div class="history-item-card glass-panel"${i >= HISTORY_PAGE_SIZE ? ' hidden' : ''}>${R.historyCardInnerHtml(post)}</div>`
        ).join('\n') + '\n            '
        : `<div class="glass-panel" style="grid-column: span 3; text-align: center; padding: 50px; color: var(--color-text-muted);">아직 등록된 공연 실적이 없습니다. 관리자 화면에서 게시글을 작성해주세요.</div>`;
    html = injectBlock(html, 'history-grid', cards);

    const totalPages = Math.max(1, Math.ceil(history.length / HISTORY_PAGE_SIZE));
    let pager = '';
    if (totalPages > 1) {
        pager = `<button type="button" class="history-page-btn history-page-arrow" disabled>‹</button>`;
        for (let i = 1; i <= totalPages; i++) {
            pager += `<button type="button" class="history-page-btn${i === 1 ? ' active' : ''}">${i}</button>`;
        }
        pager += `<button type="button" class="history-page-btn history-page-arrow">›</button>`;
    }
    html = injectBlock(html, 'history-pagination', pager);
    write('history/index.html', html);
}

/* ---------- sitemap.xml ---------- */
const { execSync } = require('child_process');

// 파일의 마지막 커밋 날짜 (커밋 전이거나 git 이 없으면 오늘)
function gitDate(rel) {
    try {
        const out = execSync(`git log -1 --format=%cI -- "${rel}"`, { cwd: ROOT, encoding: 'utf8' }).trim();
        if (out) return out.slice(0, 10);
    } catch (e) { }
    return today();
}
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
const maxDate = (...dates) => dates.filter(Boolean).map(d => String(d).slice(0, 10)).sort().pop();

function buildSitemap(programs, rawHistory) {
    const progUpdated = maxDate(...programs.map(p => p._updateTime));
    const histUpdated = maxDate(...rawHistory.map(p => p._updateTime));
    const pages = [
        { loc: '/', file: 'index.html', changefreq: 'weekly', priority: '1.0' },
        { loc: '/about/', file: 'about/index.html', changefreq: 'monthly', priority: '0.8' },
        { loc: '/history/', file: 'history/index.html', changefreq: 'weekly', priority: '0.8', data: histUpdated },
        { loc: '/program/', file: 'program/index.html', changefreq: 'monthly', priority: '0.9', data: progUpdated },
        ...programs.map(p => ({
            loc: R.programPath(p), file: `program/${p.id}/index.html`,
            changefreq: 'monthly', priority: '0.8', data: p._updateTime, dataOnly: true
        })),
        { loc: '/christmas/', file: 'christmas/index.html', changefreq: 'weekly', priority: '0.8' },
        { loc: '/inquiry/', file: 'inquiry/index.html', changefreq: 'monthly', priority: '0.7' }
    ];
    const urls = pages.map(p => {
        // 상세 페이지는 Firestore 수정일, 나머지는 파일 커밋일과 데이터 수정일 중 최근 값
        const lastmod = p.dataOnly ? String(p.data).slice(0, 10) : maxDate(gitDate(p.file), p.data);
        return `  <url>
    <loc>${SITE}${p.loc}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`;
    });
    write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`);
}

/* ==========================================================================
   Main
   ========================================================================== */
(async () => {
    console.log('Firestore 데이터 읽는 중...');
    const [rawPrograms, rawHistory] = await Promise.all([fetchCollection('programs'), fetchCollection('history')]);
    const programs = normalizePrograms(rawPrograms);
    const history = normalizeHistory(rawHistory);
    console.log(`프로그램 ${programs.length}개, 공개 히스토리 ${history.length}개`);

    // 삭제된 프로그램의 옛 상세 폴더 정리 (program/ 아래 index.html 하나만 있는 폴더)
    const keep = new Set(programs.map(p => p.id));
    for (const entry of fs.readdirSync(path.join(ROOT, 'program'), { withFileTypes: true })) {
        if (!entry.isDirectory() || keep.has(entry.name)) continue;
        const dir = path.join(ROOT, 'program', entry.name);
        const files = fs.readdirSync(dir);
        if (files.length === 1 && files[0] === 'index.html' && read(`program/${entry.name}/index.html`).includes('scripts/build-static.js')) {
            fs.rmSync(dir, { recursive: true });
            console.log(`  삭제: program/${entry.name}/`);
        }
    }

    buildPartials();
    buildProgramList(programs);
    buildProgramDetails(programs, history);
    buildHistory(history);
    buildSitemap(programs, rawHistory);

    console.log(written.length ? `변경된 파일 ${written.length}개:\n  ${written.join('\n  ')}` : '변경 사항 없음');
})().catch(err => {
    console.error(err);
    process.exit(1);
});
