import React, { useMemo } from 'react';
import katex from 'katex';

interface KatexBlockProps {
  latex: string;
  displayMode?: boolean;
}

export const KatexBlock: React.FC<KatexBlockProps> = ({ latex, displayMode = true }) => {
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex, {
        displayMode,
        throwOnError: false,
        strict: false,
      });
    } catch {
      return latex;
    }
  }, [latex, displayMode]);

  return <div dangerouslySetInnerHTML={{ __html: html }} />;
};
