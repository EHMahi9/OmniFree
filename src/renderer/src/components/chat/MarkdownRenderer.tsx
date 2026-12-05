import React, { useMemo, useState } from 'react';
import { parseMarkdown, type InlineToken, type MarkdownBlock } from '../../../../shared/markdown';

interface MarkdownRendererProps {
  content: string;
  compact?: boolean;
  isStreaming?: boolean;
}

const InlineTokens: React.FC<{ tokens: InlineToken[] }> = ({ tokens }) => (
  <>
    {tokens.map((tok, idx) => {
      if (tok.type === 'code') {
        return (
          <code
            key={idx}
            style={{
              fontFamily: "var(--font-mono, 'Fira Code', monospace)",
              fontSize: '0.88em',
              background: 'var(--omni-card, #161b22)',
              border: '1px solid var(--omni-border-subtle, #21262d)',
              borderRadius: '4px',
              padding: '1px 5px',
              overflowWrap: 'anywhere',
            }}
          >
            {tok.text}
          </code>
        );
      }
      if (tok.type === 'strong') {
        return <strong key={idx}>{tok.text}</strong>;
      }
      if (tok.type === 'em') {
        return <em key={idx}>{tok.text}</em>;
      }
      if (tok.type === 'br') {
        return <br key={idx} />;
      }
      if (tok.type === 'link') {
        return (
          <a
            key={idx}
            href={tok.href}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              color: 'var(--omni-accent, #58a6ff)',
              textDecoration: 'underline',
              overflowWrap: 'anywhere',
            }}
          >
            {tok.text}
          </a>
        );
      }
      return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
    })}
  </>
);

const CodeBlockView: React.FC<{ lang: string; code: string; unclosed?: boolean; isStreaming?: boolean }> = ({
  lang,
  code,
  unclosed,
  isStreaming = false,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(code).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }).catch(() => {});
    }
  };

  return (
    <div
      style={{
        background: 'var(--omni-terminal-bg)',
        border: '1px solid var(--omni-border)',
        borderRadius: '8px',
        overflow: 'hidden',
        margin: '10px 0',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '6px 12px',
          background: 'var(--omni-card)',
          borderBottom: '1px solid var(--omni-border-subtle)',
          fontSize: '12px',
          color: 'var(--omni-text-muted)',
        }}
      >
        <span style={{ fontFamily: 'var(--omni-font-mono)', fontWeight: 600 }}>
          {lang || 'text'}{unclosed ? (isStreaming ? ' (streaming...)' : ' (incomplete block)') : ''}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy ${lang || 'code'} block`}
          style={{
            background: 'transparent',
            border: '1px solid var(--omni-border)',
            color: copied ? 'var(--omni-success)' : 'var(--omni-text-secondary)',
            borderRadius: '4px',
            padding: '2px 8px',
            fontSize: '12px',
            cursor: 'pointer',
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre
        style={{
          margin: 0,
          padding: '12px 14px',
          overflowX: 'auto',
          maxWidth: '100%',
          fontSize: '13px',
          lineHeight: 1.55,
          fontFamily: 'var(--omni-font-mono)',
          color: 'var(--omni-terminal-text)',
        }}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
};

const BlockView: React.FC<{ block: MarkdownBlock; compact?: boolean; isStreaming?: boolean }> = ({
  block,
  compact,
  isStreaming = false,
}) => {
  if (block.type === 'think') {
    return (
      <details
        open={Boolean(block.unclosed && isStreaming)}
        style={{
          margin: '8px 0 12px 0',
          padding: '8px 12px',
          borderRadius: '8px',
          border: '1px solid var(--omni-border-subtle)',
          borderLeft: '3px solid var(--omni-accent-border)',
          background: 'var(--omni-surface)',
          color: 'var(--omni-text-muted)',
        }}
      >
        <summary
          style={{
            cursor: 'pointer',
            fontSize: '12.5px',
            fontWeight: 600,
            color: 'var(--omni-text-secondary)',
            userSelect: 'none',
          }}
        >
          {block.unclosed
            ? isStreaming
              ? 'Reasoning trace (streaming...)'
              : 'Reasoning trace (incomplete)'
            : 'Reasoning trace'}
        </summary>
        <div
          style={{
            marginTop: '8px',
            paddingTop: '8px',
            borderTop: '1px solid var(--omni-border-subtle)',
            fontSize: compact ? '12.5px' : '13px',
            lineHeight: 1.55,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {block.content}
        </div>
      </details>
    );
  }
  if (block.type === 'code') {
    return <CodeBlockView lang={block.lang} code={block.code} unclosed={block.unclosed} isStreaming={isStreaming} />;
  }
  if (block.type === 'hr') {
    return <hr style={{ border: 'none', borderTop: '1px solid var(--omni-border-subtle, #21262d)', margin: '14px 0' }} />;
  }
  if (block.type === 'heading') {
    const sizes: Record<number, string> = compact
      ? { 1: '15px', 2: '14px', 3: '13.5px', 4: '13px', 5: '12.5px', 6: '12px' }
      : { 1: '19px', 2: '17px', 3: '15.5px', 4: '14.5px', 5: '14px', 6: '13.5px' };
    const Tag = (`h${block.level}`) as keyof React.JSX.IntrinsicElements;
    return (
      <Tag
        style={{
          margin: '14px 0 6px 0',
          fontSize: sizes[block.level],
          fontWeight: 700,
          lineHeight: 1.35,
          color: 'var(--omni-text, #f0f6fc)',
        }}
      >
        <InlineTokens tokens={block.inlines} />
      </Tag>
    );
  }
  if (block.type === 'blockquote') {
    return (
      <blockquote
        style={{
          margin: '10px 0',
          padding: '4px 12px',
          borderLeft: '3px solid var(--omni-accent-border, #388bfd)',
          color: 'var(--omni-text-secondary, #c9d1d9)',
          background: 'var(--omni-card, #161b22)',
          borderRadius: '0 6px 6px 0',
        }}
      >
        {block.blocks.map((child, idx) => (
          <BlockView key={idx} block={child} compact={compact} />
        ))}
      </blockquote>
    );
  }
  if (block.type === 'list') {
    const ListTag = block.ordered ? 'ol' : 'ul';
    return (
      <ListTag
        style={{
          margin: '8px 0',
          paddingLeft: '22px',
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
        }}
      >
        {block.items.map((item, idx) => (
          <li key={idx} style={{ lineHeight: 1.6 }}>
            <InlineTokens tokens={item} />
          </li>
        ))}
      </ListTag>
    );
  }
  if (block.type === 'table') {
    return (
      <div style={{ overflowX: 'auto', maxWidth: '100%', margin: '10px 0' }}>
        <table
          style={{
            borderCollapse: 'collapse',
            width: '100%',
            fontSize: compact ? '12px' : '13px',
            border: '1px solid var(--omni-border, #30363d)',
          }}
        >
          <thead>
            <tr style={{ background: 'var(--omni-card, #161b22)' }}>
              {block.headers.map((head, idx) => (
                <th
                  key={idx}
                  style={{
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderBottom: '1px solid var(--omni-border, #30363d)',
                    borderRight: '1px solid var(--omni-border-subtle, #21262d)',
                    fontWeight: 600,
                    color: 'var(--omni-text, #f0f6fc)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <InlineTokens tokens={head} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rIdx) => (
              <tr
                key={rIdx}
                style={{
                  background: rIdx % 2 === 1 ? 'var(--omni-card, rgba(22,27,34,0.4))' : 'transparent',
                }}
              >
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    style={{
                      padding: '7px 10px',
                      borderBottom: '1px solid var(--omni-border-subtle, #21262d)',
                      borderRight: '1px solid var(--omni-border-subtle, #21262d)',
                      color: 'var(--omni-text-secondary, #c9d1d9)',
                      verticalAlign: 'top',
                    }}
                  >
                    <InlineTokens tokens={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <p style={{ margin: '8px 0', lineHeight: 1.65, overflowWrap: 'anywhere' }}>
      <InlineTokens tokens={block.inlines} />
    </p>
  );
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content, compact = false, isStreaming = false }) => {
  const blocks = useMemo(() => parseMarkdown(content), [content]);
  return (
    <div
      style={{
        fontSize: compact ? '13px' : '15.5px',
        lineHeight: 1.7,
        color: 'var(--omni-text)',
        overflowWrap: 'anywhere',
        fontFamily: 'var(--omni-font-sans)',
      }}
    >
      {blocks.map((block, idx) => (
        <BlockView key={idx} block={block} compact={compact} isStreaming={isStreaming} />
      ))}
    </div>
  );
};
