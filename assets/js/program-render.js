/**
 * 인생마술 — 프로그램/히스토리 HTML 렌더러
 *
 * 브라우저(main.js)와 정적 페이지 빌드 스크립트(scripts/build-static.js)가 함께 쓴다.
 * 두 곳이 같은 함수로 HTML을 만들어야 미리 구운 화면과 JS가 다시 그린 화면이 똑같이 보인다.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.ProgramRender = factory();
})(typeof self !== 'undefined' ? self : this, function () {

    function esc(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // 상세 페이지 주소 (정적으로 구운 페이지)
    function programPath(prog) {
        return `/program/${encodeURIComponent(prog.docId || prog.id)}/`;
    }

    const DEFAULT_PROGRAM_IMAGE = '/assets/images/program/program1-1.jpg';

    /* ---------- 프로그램 목록 카드 ---------- */
    function programCardHtml(prog) {
        const imgSrc = (prog.images && prog.images.length > 0) ? prog.images[0] : DEFAULT_PROGRAM_IMAGE;
        return `<div class="tilt-card-container" data-href="${programPath(prog)}">
            <div class="tilt-card glass-panel js-tilt" style="cursor:pointer;">
                <img class="card-bg-img" src="${esc(imgSrc)}" alt="${esc(prog.title)}">
                <div class="card-pattern-overlay" style="background-color: rgba(138, 43, 226, 0.05);"></div>
                <div class="card-content">
                    <span class="card-tag">${esc(prog.tag || '')}</span>
                    <h4 class="card-title">${esc(prog.title)}</h4>
                    <p class="card-desc">${esc(prog.shortDesc || '')}</p>
                </div>
            </div>
        </div>`;
    }

    /* ---------- 히스토리 게시판 카드 (안쪽 HTML) ---------- */
    const HISTORY_PLACEHOLDER_SVG = `
                    <svg class="history-img-placeholder-svg" viewBox="0 0 24 24">
                        <path d="M12 3c-4.97 0-9 3.185-9 7.115 0 2.557 1.707 4.8 4.27 6.054-.188.702-.68 2.531-.777 2.893-.118.438.148.433.31.325.127-.085 2.012-1.366 2.805-1.902.443.084.903.13 1.392.13 4.97 0 9-3.186 9-7.115C21 6.185 16.97 3 12 3zm0 13c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/>
                    </svg>`;

    function historyCardInnerHtml(post) {
        return `
                <div class="history-img-box">
                    ${post.image ? `<img src="${post.image}" alt="공연 현장" onerror="window._hImg(this)">` : HISTORY_PLACEHOLDER_SVG}
                </div>
                <div class="history-text-box">
                    <div class="history-date-loc">
                        <span>📅 ${post.date}</span>
                        <span>📍 ${post.location}</span>
                    </div>
                    <h4 class="history-card-title">[${post.program}] ${post.title}</h4>
                    <p class="history-card-desc">${post.description}</p>
                </div>
            `;
    }

    /* ---------- 상세 페이지: 이 공연의 최근 실적 카드 (안쪽 HTML) ---------- */
    function detailHistoryCardInnerHtml(post, withImage) {
        const thumb = (withImage && post.image)
            ? `<img alt="" src="${esc(post.image)}" onerror="this.parentNode.innerHTML='&lt;div class=&quot;detail-history-thumb-placeholder&quot;&gt;✦&lt;/div&gt;'">`
            : `<div class="detail-history-thumb-placeholder">✦</div>`;
        return `
                    <div class="detail-history-thumb">${thumb}</div>
                    <div class="detail-history-body">
                        <div class="detail-history-date">${esc(post.date)}</div>
                        <div class="detail-history-title">${esc(post.title)}</div>
                        <div class="detail-history-loc">📍 ${esc(post.location)}</div>
                    </div>`;
    }

    // 히스토리의 program 값은 등록 당시 제목이라 현재 제목과 형식이 다를 수 있다
    // (예: '<무지개 빛 마술> LED매직쇼' ↔ 'LED매직쇼 <무지개 빛 마술>').
    // 부제(<…>, (…))와 공백을 뺀 공연 이름으로 비교한다.
    function showName(t) {
        return String(t || '').replace(/<[^>]*>|\([^)]*\)/g, '').replace(/\s+/g, '');
    }

    /* ---------- 상세 페이지: 공연 소개 (Editor.js 블록) ---------- */
    // 에디터에 마크다운을 붙여넣으면 줄마다 문단 블록으로 저장되므로('## 제목', '- 항목' 등이 글자 그대로 남음)
    // 연속된 문단 블록의 줄들을 모아 마크다운으로 해석한다. 제목·표·이미지 블록은 그대로 출력.
    function renderEditorBlocks(blocks) {
        const out = [];
        let mdLines = [];
        const flushMarkdown = () => {
            if (mdLines.length) out.push(renderMarkdownLines(mdLines));
            mdLines = [];
        };

        blocks.forEach(block => {
            if (block.type === 'paragraph') {
                mdLines.push(...String(block.data.text || '').split(/<br\s*\/?>/i));
                return;
            }
            flushMarkdown();
            out.push(renderStructuredBlock(block));
        });
        flushMarkdown();
        return out.join('');
    }

    // 굵게/기울임/코드/링크 (Editor.js 가 저장한 <b>, <i>, <a> 등 HTML 은 그대로 둔다)
    function renderInlineMarkdown(text) {
        return text
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/__(.+?)__/g, '<strong>$1</strong>')
            .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\*)/g, '$1<em>$2</em>')
            .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    }

    function renderMarkdownLines(lines) {
        const html = [];
        let list = null; // { tag: 'ul' | 'ol', items: [] }
        let table = null; // rows (string[][])

        const flushList = () => {
            if (list) html.push(`<${list.tag}>${list.items.map(i => `<li>${i}</li>`).join('')}</${list.tag}>`);
            list = null;
        };
        const flushTable = () => {
            if (table) {
                const [head, ...body] = table;
                html.push('<table><tr>' + head.map(c => `<th>${renderInlineMarkdown(c)}</th>`).join('') + '</tr>'
                    + body.map(r => '<tr>' + r.map(c => `<td>${renderInlineMarkdown(c)}</td>`).join('') + '</tr>').join('')
                    + '</table>');
            }
            table = null;
        };
        const flushAll = () => { flushList(); flushTable(); };

        lines.forEach(raw => {
            const line = raw.replace(/&nbsp;/g, ' ').trim();
            if (!line) return;
            let m;

            // 표: | a | b |  (구분선 |---|---| 은 건너뜀)
            if (/^\|.*\|$/.test(line)) {
                flushList();
                if (/^\|[\s:|-]+\|$/.test(line)) return;
                table = table || [];
                table.push(line.slice(1, -1).split('|').map(c => c.trim()));
                return;
            }
            flushTable();

            if ((m = line.match(/^[-*•]\s+(.*)$/))) {
                if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; }
                list.items.push(renderInlineMarkdown(m[1]));
                return;
            }
            if ((m = line.match(/^\d+[.)]\s+(.*)$/))) {
                if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; }
                list.items.push(renderInlineMarkdown(m[1]));
                return;
            }
            flushList();

            if ((m = line.match(/^(#{1,4})\s+(.*)$/))) {
                // 페이지 제목이 h1 이므로 # 과 ## 모두 h2 로 표시
                const lvl = Math.max(2, m[1].length);
                html.push(`<h${lvl}>${renderInlineMarkdown(m[2])}</h${lvl}>`);
            } else if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
                html.push('<hr>');
            } else if ((m = line.match(/^(?:&gt;|>)\s?(.*)$/))) {
                html.push(`<blockquote>${renderInlineMarkdown(m[1])}</blockquote>`);
            } else {
                html.push(`<p>${renderInlineMarkdown(line)}</p>`);
            }
        });
        flushAll();
        return html.join('');
    }

    function renderStructuredBlock(block) {
        if (block.type === 'header') {
            const lvl = block.data.level || 2;
            return `<h${lvl}>${renderInlineMarkdown(block.data.text || '')}</h${lvl}>`;
        }
        if (block.type === 'table') {
            const rows = block.data.content || [];
            const hasHead = block.data.withHeadings;
            let html = '<table>';
            rows.forEach((row, ri) => {
                const tag = (hasHead && ri === 0) ? 'th' : 'td';
                html += '<tr>' + row.map(cell => `<${tag}>${cell}</${tag}>`).join('') + '</tr>';
            });
            html += '</table>';
            return html;
        }
        if (block.type === 'image') {
            return `<img src="${block.data.file?.url || block.data.url || ''}" alt="${block.data.caption || ''}">`;
        }
        return '';
    }

    // 공연 소개 영역 (블록 → 짧은 소개 → 준비 중 문구 순)
    function programContentHtml(prog) {
        if (prog.content && prog.content.blocks && prog.content.blocks.length > 0) {
            return renderEditorBlocks(prog.content.blocks);
        }
        if (prog.shortDesc) return `<p>${prog.shortDesc}</p>`;
        return `<div class="detail-empty-state">공연 소개가 준비 중입니다.</div>`;
    }

    function timetableRowHtml(row) {
        return `
                        <div class="detail-timetable-time">${row.time}</div>
                        <div class="detail-timetable-dot"></div>
                        <div class="detail-timetable-label">${row.label}</div>`;
    }

    return {
        esc,
        programPath,
        programCardHtml,
        historyCardInnerHtml,
        detailHistoryCardInnerHtml,
        showName,
        renderEditorBlocks,
        programContentHtml,
        timetableRowHtml
    };
});
