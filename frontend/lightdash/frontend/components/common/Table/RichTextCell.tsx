// @ts-nocheck
import { useMantineColorScheme } from '@mantine/core';
import MarkdownPreview from '@uiw/react-markdown-preview';
import type { Root } from 'hast';
import React, { type FC } from 'react';
import rehypeExternalLinks from 'rehype-external-links';
import { sanitizeMarkdown } from '@/lightdash/adapter/shims/markdown'; // SHUZI-PATCH
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import type { Plugin } from 'unified';
import styles from './RichTextCell.module.css';

interface RichTextCellProps {
    content: string;
}


const sanitizeSchema = {
    ...defaultSchema,
    attributes: {
        ...defaultSchema.attributes,
        '*': [...(defaultSchema.attributes?.['*'] || []), 'style'],
    },
};



const rehypeRemoveLineBreaks: Plugin<[], Root> = () => {
    return (tree) => {

        function walk(node: any): void {

            if (node.type === 'text' && node.value) {

                node.value = node.value
                    .replace(/^\s*\n+/, '')
                    .replace(/\n+\s*$/, '');
            }


            if (node.children && Array.isArray(node.children)) {
                node.children.forEach(walk);
            }
        }

        walk(tree);
    };
};

const RichTextCell: FC<RichTextCellProps> = ({ content }) => {
    const { colorScheme } = useMantineColorScheme();


    const handleClick = (e: React.MouseEvent) => {
        const target = e.target as HTMLElement;

        if (target.tagName === 'A' || target.closest('a')) {
            e.stopPropagation();
        }
    };

    return (
        <div
            data-color-mode={colorScheme}
            className={styles.richTextCell}
            onClick={handleClick}
        >
            <MarkdownPreview
                source={content}
                skipHtml={false}
                rehypePlugins={[
                    rehypeRemoveLineBreaks,
                    rehypeRaw,
                    ...sanitizeMarkdown(sanitizeSchema), // SHUZI-PATCH
                    [rehypeExternalLinks, { target: '_blank' }],
                ]}
            />
        </div>
    );
};

export default RichTextCell;
