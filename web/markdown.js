// Leafnote Markdown renderer — a small, dependency-free, XSS-safe parser
// supporting the most common Markdown features. Exposed as window.LeafnoteMarkdown.
(function (global) {
  'use strict';

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(u) {
    const t = String(u || '').trim();
    if (/^(https?:\/\/|mailto:|#|\/)/i.test(t)) return t;
    return null;
  }

  // Inline formatting. Runs on text that is already HTML-escaped.
  function inline(text) {
    let s = escapeHtml(text);
    const stash = [];

    function stashHtml(html) {
      stash.push(html);
      return '\u0000' + (stash.length - 1) + '\u0000';
    }

    // Code spans (protected so later rules do not touch their contents).
    s = s.replace(/`([^`]+)`/g, function (m, c) {
      return stashHtml('<code>' + c + '</code>');
    });

    // Images
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, u) {
      const href = safeUrl(u);
      return href ? stashHtml('<img src="' + href + '" alt="' + escapeHtml(alt) + '">') : m;
    });

    // Links
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, t, u) {
      const href = safeUrl(u);
      return href ? stashHtml('<a href="' + href + '" target="_blank" rel="noopener">' + t + '</a>') : m;
    });

    // Bare URLs
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, function (m, pre, url) {
      return pre + stashHtml('<a href="' + url + '" target="_blank" rel="noopener">' + url + '</a>');
    });

    // At this point URLs and code are stashed, so emphasis rules are safe.
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // Restore stashed HTML.
    s = s.replace(/\u0000(\d+)\u0000/g, function (m, i) { return stash[+i]; });

    return s;
  }

  function codeBlock(code, lang) {
    const label = lang ? '<span class="code-lang">' + escapeHtml(lang) + '</span>' : '';
    return '<div class="code-block">' +
      '<div class="code-head">' + label + '<button class="code-copy" type="button">Copy</button></div>' +
      '<pre><code>' + escapeHtml(code) + '</code></pre>' +
      '</div>';
  }

  function taskItem(text) {
    const m = text.match(/^\[([ xX])\]\s+(.*)$/);
    if (m) {
      const checked = m[1].toLowerCase() === 'x';
      return '<input type="checkbox" disabled' + (checked ? ' checked' : '') + '> ' + inline(m[2]);
    }
    return inline(text);
  }

  function splitTable(line) {
    if (line.indexOf('|') === -1) return null;
    let s = line.trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
    return s.split('|').map(function (c) { return c.trim(); });
  }

  function isTableSep(line) {
    const cells = splitTable(line);
    if (!cells || cells.length === 0) return false;
    let hasDash = false;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c === '') continue;
      if (!/^:?-+:?$/.test(c)) return false;
      hasDash = true;
    }
    return hasDash;
  }

  function tableAligns(line) {
    const cells = splitTable(line) || [];
    return cells.map(function (c) {
      const left = c.charAt(0) === ':';
      const right = c.charAt(c.length - 1) === ':';
      if (left && right) return 'center';
      if (right) return 'right';
      if (left) return 'left';
      return '';
    });
  }

  function renderMarkdown(src) {
    if (src == null || src === '') return '';
    const lines = src.replace(/\r\n?/g, '\n').split('\n');
    let html = '';
    let i = 0;
    let inCode = false;
    let codeLang = '';
    let codeBuf = [];
    let listType = null;
    let inQuote = false;
    let para = [];

    function flushPara() {
      if (para.length) {
        html += '<p>' + para.map(inline).join('<br>') + '</p>';
        para = [];
      }
    }
    function closeList() {
      if (listType) { html += '</' + listType + '>'; listType = null; }
    }
    function closeQuote() {
      if (inQuote) { html += '</blockquote>'; inQuote = false; }
    }

    while (i < lines.length) {
      const line = lines[i];

      const fence = line.match(/^```(.*)$/);
      if (fence) {
        if (!inCode) {
          flushPara(); closeList(); closeQuote();
          inCode = true;
          codeLang = fence[1].trim();
          codeBuf = [];
        } else {
          html += codeBlock(codeBuf.join('\n'), codeLang);
          inCode = false;
          codeBuf = [];
        }
        i++; continue;
      }
      if (inCode) { codeBuf.push(line); i++; continue; }

      if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
        flushPara(); closeList(); closeQuote();
        html += '<hr>';
        i++; continue;
      }

      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        flushPara(); closeList(); closeQuote();
        const level = h[1].length;
        html += '<h' + level + '>' + inline(h[2]) + '</h' + level + '>';
        i++; continue;
      }

      if (/^\s*>\s?/.test(line)) {
        flushPara(); closeList();
        if (!inQuote) { html += '<blockquote>'; inQuote = true; }
        html += '<p>' + inline(line.replace(/^\s*>\s?/, '')) + '</p>';
        i++; continue;
      }
      if (inQuote) closeQuote();

      // Tables
      const headerCells = splitTable(line);
      if (headerCells && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        flushPara(); closeList(); closeQuote();
        const aligns = tableAligns(lines[i + 1]);
        html += '<table><thead><tr>' + headerCells.map(function (c, idx) {
          const a = aligns[idx] ? ' style="text-align:' + aligns[idx] + '"' : '';
          return '<th' + a + '>' + inline(c) + '</th>';
        }).join('') + '</tr></thead><tbody>';
        i += 2;
        while (i < lines.length) {
          const row = splitTable(lines[i]);
          if (!row) break;
          html += '<tr>' + row.map(function (c, idx) {
            const a = aligns[idx] ? ' style="text-align:' + aligns[idx] + '"' : '';
            return '<td' + a + '>' + inline(c) + '</td>';
          }).join('') + '</tr>';
          i++;
        }
        html += '</tbody></table>';
        continue;
      }

      const ul = line.match(/^\s*[-*+]\s+(.*)$/);
      if (ul) {
        flushPara(); closeQuote();
        if (listType !== 'ul') { closeList(); html += '<ul>'; listType = 'ul'; }
        html += '<li>' + taskItem(ul[1]) + '</li>';
        i++; continue;
      }

      const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (ol) {
        flushPara(); closeQuote();
        if (listType !== 'ol') { closeList(); html += '<ol>'; listType = 'ol'; }
        html += '<li>' + taskItem(ol[1]) + '</li>';
        i++; continue;
      }

      if (line.trim() === '') {
        flushPara(); closeList(); closeQuote();
        i++; continue;
      }

      closeList(); closeQuote();
      para.push(line);
      i++;
    }

    if (inCode) html += codeBlock(codeBuf.join('\n'), codeLang);
    flushPara(); closeList(); closeQuote();
    return html;
  }

  global.LeafnoteMarkdown = {
    render: renderMarkdown,
    escapeHtml: escapeHtml
  };
})(window);
