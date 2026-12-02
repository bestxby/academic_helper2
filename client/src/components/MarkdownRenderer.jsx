import { createContext, useContext } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

// Transform text nodes only, leaving existing links, code and invalid IDs untouched.
function citationLinks(labels) {
  return () => (tree) => {
    function visit(parent) {
      if (!parent.children || ['link', 'linkReference', 'code', 'inlineCode'].includes(parent.type)) return;
      parent.children = parent.children.flatMap(node => {
        if (node.type !== 'text') { visit(node); return [node]; }
        return node.value.split(/(\[E\d+\])/g).map(value => {
          const id = value.slice(1, -1);
          const text = { type: 'text', value };
          return /^\[E\d+\]$/.test(value) && labels.has(id)
            ? { type: 'link', url: '#evidence-' + id, children: [text] } : text;
        });
      });
    }
    visit(tree);
  };
}
const CitationContext = createContext(null);
function CitationAnchor({ href, children }) {
  const { labels, onCitation } = useContext(CitationContext);
  const id = href?.replace(/^#evidence-/, '');
  if (href?.startsWith('#evidence-') && labels.has(id)) {
    return <button className="citation" onClick={e => onCitation(id, e.currentTarget)}>{children}</button>;
  }
  return <a href={href}>{children}</a>;
}
const citationComponents = { a: CitationAnchor };

export default function MarkdownRenderer({ content, evidences = [], onCitation }) {
  const labels = new Set(evidences.map(e => e.label));
  return <div className="markdown-content prose prose-sm sm:prose-base max-w-none">
    <CitationContext.Provider value={{ labels, onCitation }}>
      <ReactMarkdown components={onCitation ? citationComponents : undefined}
        remarkPlugins={onCitation ? [remarkGfm, citationLinks(labels)] : [remarkGfm]}>{content}</ReactMarkdown>
    </CitationContext.Provider>
  </div>;
}
