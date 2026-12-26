// A small, safe Markdown reader. All text is escaped first, so nothing a model writes can run.
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inline = (s) => esc(s)
  .replace(/`([^`\n]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[\s(])\*([^*\s][^*\n]*)\*(?=[\s).,!?]|$)/g, '$1<em>$2</em>');

export function render(md) {
  const out = [];
  let list = null, para = [];
  const endPara = () => { if (para.length) out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; };
  const endList = () => { if (list) out.push(`</${list}>`); list = null; };
  const parts = String(md || '').split(/```/);
  parts.forEach((block, i) => {
    if (i % 2) { endPara(); endList(); out.push('<pre><code>' + esc(block.replace(/^[^\n]*\n/, '').trimEnd()) + '</code></pre>'); return; }
    for (const line of block.split('\n')) {
      let m;
      if (!line.trim()) { endPara(); endList(); }
      else if ((m = line.match(/^#{1,6}\s+(.*)/))) { endPara(); endList(); out.push(`<p class="hd">${inline(m[1])}</p>`); }
      else if ((m = line.match(/^\s*(?:([-*•・])|(\d+)[.)])\s+(.*)/))) {
        endPara();
        const kind = m[1] ? 'ul' : 'ol';
        if (list !== kind) { endList(); list = kind; out.push(kind === 'ol' && m[2] !== '1' ? `<ol start="${+m[2]}">` : `<${kind}>`); }
        out.push(`<li>${inline(m[3])}</li>`);
      } else { endList(); para.push(line); }
    }
  });
  endPara(); endList();
  return out.join('');
}
export const stripFrontMatter = (s) => s.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
