// @ts-nocheck
import { Box, Text } from '@mantine/core';
import { RichTextEditor } from '@mantine/tiptap';
import Placeholder from '@tiptap/extension-placeholder';
import {
    useEditor,
    type AnyExtension,
    type Editor,
    type JSONContent,
} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
    forwardRef,
    useEffect,
    useImperativeHandle,
    useRef,
    useState,
    type ClipboardEvent as ReactClipboardEvent,
    type ReactNode,
} from 'react';
import classes from './PromptComposer.module.css';

export type PromptComposerHandle = {
    editor: Editor | null;
    getText: () => string;
    clear: () => void;
    focus: () => void;
    insertContent: (content: JSONContent[]) => void;
};

type PromptComposerVariant = 'card' | 'inline';



type PromptComposerSize = 'sm' | 'md' | 'lg';


type PromptComposerAccent = 'none' | 'indigo';

type Props = {
    variant?: PromptComposerVariant;
    size?: PromptComposerSize;
    accent?: PromptComposerAccent;
    placeholder?: string;
    defaultValue?: string;
    autoFocus?: boolean;

    disabled?: boolean;


    submitDisabled?: boolean;

    extensions?: AnyExtension[];

    onSubmit?: (text: string) => void;
    onEmptyChange?: (isEmpty: boolean) => void;
    onValueChange?: (text: string) => void;
    onPaste?: (event: ReactClipboardEvent) => void;
    onMouseDown?: () => void;


    onEditorReady?: (editor: Editor) => void;


    shouldBlockSubmit?: (editor: Editor | null) => boolean;

    header?: ReactNode;

    attachments?: ReactNode;
    toolbarLeft?: ReactNode;
    toolbarRight?: ReactNode;
    className?: string;
};

const PromptComposer = forwardRef<PromptComposerHandle, Props>(
    function PromptComposer(
        {
            variant = 'card',
            size = 'lg',
            accent = 'none',
            placeholder = '',
            defaultValue,
            autoFocus = false,
            disabled = false,
            submitDisabled = false,
            extensions = [],
            onSubmit,
            onEmptyChange,
            onValueChange,
            onPaste,
            onMouseDown,
            onEditorReady,
            shouldBlockSubmit,
            header,
            attachments,
            toolbarLeft,
            toolbarRight,
            className,
        },
        ref,
    ) {


        const onSubmitRef = useRef(onSubmit);
        onSubmitRef.current = onSubmit;
        const onPasteRef = useRef(onPaste);
        onPasteRef.current = onPaste;
        const onValueChangeRef = useRef(onValueChange);
        onValueChangeRef.current = onValueChange;
        const onEmptyChangeRef = useRef(onEmptyChange);
        onEmptyChangeRef.current = onEmptyChange;
        const submitDisabledRef = useRef(submitDisabled);
        submitDisabledRef.current = submitDisabled;
        const shouldBlockSubmitRef = useRef(shouldBlockSubmit);
        shouldBlockSubmitRef.current = shouldBlockSubmit;
        const editorRef = useRef<Editor | null>(null);

        const [isEmpty, setIsEmpty] = useState(!defaultValue);

        const editor = useEditor({
            extensions: [
                StarterKit.configure({

                    heading: false,
                    bulletList: false,
                    orderedList: false,
                    blockquote: false,
                    codeBlock: false,
                    horizontalRule: false,
                    link: false,
                    underline: false,
                    trailingNode: false,
                }),



                Placeholder.configure({
                    placeholder: variant === 'inline' ? '' : placeholder,
                }),
                ...extensions,
            ],
            editable: !disabled,
            autofocus: autoFocus,
            content: defaultValue ?? '',
            onUpdate: ({ editor: ed }) => {
                setIsEmpty(ed.isEmpty);
                onEmptyChangeRef.current?.(ed.isEmpty);
                onValueChangeRef.current?.(ed.getText());
            },
            editorProps: {
                handleKeyDown: (_, event) => {
                    if (
                        event.key !== 'Enter' ||
                        event.shiftKey ||
                        event.isComposing
                    ) {
                        return false;
                    }
                    const ed = editorRef.current;
                    if (shouldBlockSubmitRef.current?.(ed)) return false;
                    const text = ed?.getText({ blockSeparator: '\n' }) ?? '';
                    if (!text.trim()) return true;
                    event.preventDefault();


                    if (!submitDisabledRef.current) {
                        onSubmitRef.current?.(text);
                    }
                    return true;
                },
                handleDOMEvents: {
                    paste: (_view, event) => {
                        onPasteRef.current?.(
                            event as unknown as ReactClipboardEvent,
                        );

                        return false;
                    },
                },
            },
        });
        editorRef.current = editor;

        useEffect(() => {
            editor?.setEditable(!disabled);
        }, [editor, disabled]);

        const onEditorReadyRef = useRef(onEditorReady);
        onEditorReadyRef.current = onEditorReady;
        useEffect(() => {
            if (editor) onEditorReadyRef.current?.(editor);
        }, [editor]);

        useImperativeHandle(
            ref,
            () => ({
                editor,
                getText: () => editor?.getText({ blockSeparator: '\n' }) ?? '',
                clear: () => {
                    editor?.commands.clearContent();
                    setIsEmpty(true);
                },
                focus: () => editor?.commands.focus('end'),
                insertContent: (content) => {
                    editor?.chain().focus().insertContent(content).run();
                },
            }),
            [editor],
        );

        const isInline = variant === 'inline';
        const editorSurface = (
            <RichTextEditor
                editor={editor}
                classNames={{
                    root: classes.editorRoot,
                    content: isInline
                        ? classes.inlineEditorContent
                        : classes.editorContent,
                }}
            >
                <RichTextEditor.Content />
            </RichTextEditor>
        );

        return (
            <Box
                className={`${classes.root} ${className ?? ''}`}
                data-variant={variant}
                data-size={size}
                data-accent={accent}
                data-disabled={disabled || undefined}
                onMouseDown={onMouseDown}
            >
                {header && <Box className={classes.header}>{header}</Box>}

                {isInline && toolbarLeft && (
                    <Box className={classes.inlineActions}>{toolbarLeft}</Box>
                )}

                {isInline ? (
                    <Box className={classes.inlineMain}>
                        <Box className={classes.inlineEditorWrap}>
                            {editorSurface}
                            {isEmpty && placeholder && (
                                <Text
                                    aria-hidden
                                    className={classes.inlinePlaceholder}
                                >
                                    {placeholder}
                                </Text>
                            )}
                        </Box>
                        {attachments && (
                            <Box className={classes.attachments}>
                                {attachments}
                            </Box>
                        )}
                    </Box>
                ) : (
                    editorSurface
                )}

                {!isInline && attachments && (
                    <Box className={classes.attachments}>{attachments}</Box>
                )}

                {isInline
                    ? toolbarRight && (
                          <Box className={classes.inlineActions}>
                              {toolbarRight}
                          </Box>
                      )
                    : (toolbarLeft || toolbarRight) && (
                          <Box className={classes.toolbar}>
                              <Box className={classes.toolbarSection}>
                                  {toolbarLeft}
                              </Box>
                              <Box className={classes.toolbarSection}>
                                  {toolbarRight}
                              </Box>
                          </Box>
                      )}
            </Box>
        );
    },
);

export default PromptComposer;
