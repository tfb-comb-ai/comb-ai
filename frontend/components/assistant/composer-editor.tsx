"use client";

import { Extension, mergeAttributes, Node, type Editor, type NodeViewRenderer } from "@tiptap/core";
import { Placeholder } from "@tiptap/extension-placeholder";
import { Plugin } from "@tiptap/pm/state";
import type { Fragment, Slice } from "@tiptap/pm/model";
import { EditorContent, useEditor } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { exitSuggestion, Suggestion, SuggestionPluginKey } from "@tiptap/suggestion";
import { forwardRef, useContext, useEffect, useImperativeHandle, useRef } from "react";
import { createRoot } from "react-dom/client";

import { useLocale } from "@/i18n/provider";

import { MentionEnvContext, MentionTag, type MentionEnv } from "@/components/assistant/mention-tag";
import { pastedFiles } from "@/lib/assistant/attachments/input";
import {
  docToMarked,
  fileIdsIn,
  isMentionKind,
  markedToDoc,
  planInsert,
  type InsertPlan,
  type Mention,
} from "@/lib/assistant/mentions";
import { cn } from "@/lib/utils";












export type ComposerHandle = {
  focus: () => void;

  insert: (mention: Mention) => InsertPlan;

  pickMention: (mention: Mention) => InsertPlan;

  remove: (match: (mention: Mention) => boolean) => void;
  mentions: () => Mention[];

  closeMentionMenu: (dropQuery?: boolean) => void;

  type: (text: string) => void;
};

type Bridge = {
  onQuery: (query: string | null) => void;
  onKey: (event: KeyboardEvent) => boolean;
  submit: () => boolean;
  submitOnEnter: boolean;
  menuOpen: boolean;
  maxLength: number;
  env: MentionEnv;
  views: Set<{ render: () => void }>;
};


const tagSpan = (doc: Editor["state"]["doc"], pos: number, size: number) => {
  const end = pos + size;
  const space = doc.textBetween(end, Math.min(end + 1, doc.content.size)) === " ";
  return { from: pos, to: space ? end + 1 : end };
};







const refView =
  (bridge: Bridge): NodeViewRenderer =>
  ({ node: first, getPos, editor }) => {
    const dom = document.createElement("span");
    dom.contentEditable = "false";
    const root = createRoot(dom);
    let node = first;
    const remove = () => {
      const pos = getPos();
      if (typeof pos !== "number") return;
      editor
        .chain()
        .focus()
        .deleteRange(tagSpan(editor.state.doc, pos, node.nodeSize))
        .run();
    };
    const view = {
      render: () => {
        const { kind, id, label } = node.attrs as Mention;
        root.render(
          <MentionEnvContext.Provider value={bridge.env}>
            <MentionTag
              mention={{ kind, id, label }}
              onRemove={editor.isEditable ? remove : undefined}
            />
          </MentionEnvContext.Provider>,
        );
      },
    };
    bridge.views.add(view);
    view.render();
    return {
      dom,
      update: (next) => {
        if (next.type !== node.type) return false;
        node = next;
        view.render();
        return true;
      },
      ignoreMutation: () => true,
      destroy: () => {
        bridge.views.delete(view);

        queueMicrotask(() => root.unmount());
      },
    };
  };


const fragmentToMarked = (fragment: Fragment) => {
  const nodes = fragment.toJSON() as { type: string }[] | null;
  if (!nodes?.length) return "";
  const block = nodes.some((n) => n.type === "paragraph");
  return block
    ? docToMarked({ type: "doc", content: nodes })
    : docToMarked({ type: "doc", content: [{ type: "paragraph", content: nodes }] });
};

const RefNode = Node.create<{ bridge: Bridge }>({
  name: "ref",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  draggable: false,
  addOptions: () => ({ bridge: null as unknown as Bridge }),
  addAttributes: () => ({
    kind: {
      default: "",
      parseHTML: (el) => el.getAttribute("data-ref-kind"),
      renderHTML: (attrs) => ({ "data-ref-kind": attrs.kind }),
    },
    id: {
      default: "",
      parseHTML: (el) => el.getAttribute("data-ref-id"),
      renderHTML: (attrs) => ({ "data-ref-id": attrs.id }),
    },
    label: {
      default: "",
      parseHTML: (el) => el.getAttribute("data-ref-label") ?? el.textContent,
      renderHTML: (attrs) => ({ "data-ref-label": attrs.label }),
    },
  }),
  parseHTML: () => [{ tag: "span[data-ref-kind]" }],
  renderHTML: ({ HTMLAttributes, node }) => [
    "span",
    mergeAttributes(HTMLAttributes),
    node.attrs.label,
  ],
  renderText: ({ node }) =>
    docToMarked({ type: "doc", content: [{ type: "paragraph", content: [node.toJSON()] }] }),
  addNodeView() {
    return refView(this.options.bridge);
  },
  addProseMirrorPlugins() {
    const bridge = this.options.bridge;
    return [
      Suggestion({
        editor: this.editor,
        char: "@",

        allowedPrefixes: null,
        allowSpaces: false,
        items: () => [],
        render: () => ({
          onStart: (props) => {
            bridge.menuOpen = true;
            bridge.onQuery(props.query);
          },
          onUpdate: (props) => bridge.onQuery(props.query),
          onExit: () => {
            bridge.menuOpen = false;
            bridge.onQuery(null);
          },
          onKeyDown: ({ event }) => bridge.onKey(event),
        }),
      }),
    ];
  },
});


const ComposerKeys = Extension.create<{ bridge: Bridge }>({
  name: "composerKeys",
  priority: 1000,
  addOptions: () => ({ bridge: null as unknown as Bridge }),
  addKeyboardShortcuts() {
    const bridge = this.options.bridge;
    const send = () => {
      if (bridge.menuOpen || !bridge.submitOnEnter || this.editor.view.composing) return false;
      return bridge.submit();
    };
    return {
      Enter: send,
      "Alt-Enter": send,
      "Mod-Enter": send,

      "Shift-Enter": () => this.editor.commands.splitBlock(),
    };
  },
  addProseMirrorPlugins() {
    const bridge = this.options.bridge;
    return [
      new Plugin({
        filterTransaction: (tr, state) => {
          if (!tr.docChanged || tr.doc.content.size <= state.doc.content.size) return true;
          return docToMarked(tr.doc.toJSON()).length <= bridge.maxLength;
        },
      }),
    ];
  },
});

const filesOf = (doc: Editor["state"]["doc"]) => {
  const ids: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === "ref" && node.attrs.kind === "file") ids.push(String(node.attrs.id));
  });
  return ids;
};

const mentionsOf = (doc: Editor["state"]["doc"]): Mention[] => {
  const found: Mention[] = [];
  doc.descendants((node) => {
    const { kind, id, label } = node.attrs as Record<string, string>;
    if (node.type.name === "ref" && kind && isMentionKind(kind)) found.push({ kind, id, label });
  });
  return found;
};

export const ComposerEditor = forwardRef<
  ComposerHandle,
  {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    maxLength: number;

    name?: string;

    submitOnEnter?: boolean;
    autoFocus?: boolean;
    className?: string;
    onPasteFiles?: (files: File[]) => void;

    onRemovedFiles?: (ids: string[]) => void;

    onMentionQuery?: (query: string | null) => void;

    onMentionKey?: (event: KeyboardEvent) => boolean;
    "data-slot"?: string;
  }
>(function ComposerEditor(
  {
    value,
    onChange,
    placeholder,
    maxLength,
    name,
    submitOnEnter = true,
    autoFocus,
    className,
    onPasteFiles,
    onRemovedFiles,
    onMentionQuery,
    onMentionKey,
    "data-slot": slot = "composer-editor",
  },
  ref,
) {
  const latest = useRef({ onChange, onPasteFiles, onRemovedFiles, onMentionQuery, onMentionKey });
  latest.current = { onChange, onPasteFiles, onRemovedFiles, onMentionQuery, onMentionKey };
  const host = useRef<HTMLDivElement>(null);
  const bridge = useRef<Bridge>(null as unknown as Bridge);
  if (bridge.current === null)
    bridge.current = {
      onQuery: (query) => latest.current.onMentionQuery?.(query),
      onKey: (event) => latest.current.onMentionKey?.(event) ?? false,
      submit: () => {
        const form = host.current?.closest("form");
        const button = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
        if (!form || button?.disabled) return true;
        form.requestSubmit();
        return true;
      },
      submitOnEnter,
      menuOpen: false,
      maxLength,
      env: {},
      views: new Set(),
    };
  bridge.current.submitOnEnter = submitOnEnter;
  bridge.current.maxLength = maxLength;

  const env = useContext(MentionEnvContext);
  const { locale } = useLocale();
  bridge.current.env = env;
  useEffect(() => {
    bridge.current.env = env;
    bridge.current.views.forEach((view) => view.render());
  }, [env, locale]);

  const emitted = useRef(value);
  const files = useRef<string[]>(fileIdsIn(value));

  const touched = useRef(false);

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    content: markedToDoc(value),
    autofocus: autoFocus ? "end" : false,
    extensions: [
      StarterKit.configure({
        blockquote: false,
        bold: false,
        bulletList: false,
        code: false,
        codeBlock: false,
        dropcursor: false,
        gapcursor: false,
        hardBreak: false,
        heading: false,
        horizontalRule: false,
        italic: false,
        link: false,
        listItem: false,
        listKeymap: false,
        orderedList: false,
        strike: false,
        underline: false,
        trailingNode: false,
      }),
      Placeholder.configure({ placeholder: placeholder ?? "" }),
      RefNode.configure({ bridge: bridge.current }),
      ComposerKeys.configure({ bridge: bridge.current }),
    ],
    editorProps: {
      attributes: {
        class: cn(
          "min-h-16 max-h-48 w-full overflow-y-auto px-2.5 py-2 text-base break-words whitespace-pre-wrap outline-none md:text-sm",
          "[&_p.is-editor-empty:first-child]:before:text-muted-foreground [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
          className,
        ),
        "data-slot": slot,
        role: "textbox",
        "aria-multiline": "true",
        ...(placeholder ? { "aria-label": placeholder } : {}),
      },

      clipboardTextSerializer: (slice: Slice) => fragmentToMarked(slice.content),

      handlePaste: (view, event) => {
        const data = event.clipboardData;
        if (!data) return false;
        const pasted = pastedFiles(data);
        if (pasted.length) {
          event.preventDefault();
          latest.current.onPasteFiles?.(pasted);
          return true;
        }
        const text = data.getData("text/plain");
        event.preventDefault();
        if (!text) return true;
        insertMarked(text);
        return true;
      },
    },
    onFocus: () => {
      touched.current = true;
    },
    onUpdate: ({ editor: current }) => {
      const marked = docToMarked(current.getJSON());
      emitted.current = marked;
      const now = filesOf(current.state.doc);
      const removed = files.current.filter((id) => !now.includes(id));
      files.current = now;
      latest.current.onChange(marked);
      if (removed.length) latest.current.onRemovedFiles?.(removed);
    },
  });


  const insertMarked = (text: string) => {
    if (!editor) return;
    const doc = markedToDoc(text.replace(/\r\n?/g, "\n"));
    const content = doc.content.length === 1 ? (doc.content[0]!.content ?? []) : doc.content;
    editor.chain().focus().insertContent(content).run();
  };


  useEffect(() => {
    if (!editor || value === emitted.current) return;
    emitted.current = value;



    queueMicrotask(() => {
      if (editor.isDestroyed || emitted.current !== value) return;
      files.current = fileIdsIn(value);
      editor.commands.setContent(markedToDoc(value), { emitUpdate: false });
      if (touched.current) editor.commands.focus("end");
    });
  }, [editor, value]);

  useEffect(() => {
    if (!editor) return;
    editor.extensionManager.extensions
      .filter((ext) => ext.name === "placeholder")
      .forEach((ext) => (ext.options.placeholder = placeholder ?? ""));
    editor.view.dispatch(editor.state.tr);
  }, [editor, placeholder]);

  const place = (mention: Mention, range?: { from: number; to: number }): InsertPlan => {
    if (!editor) return { action: "skip", reason: "duplicate" };
    const plan = planInsert(mentionsOf(editor.state.doc), mention);
    if (plan.action === "skip") {
      if (range) editor.chain().focus().deleteRange(range).run();
      return plan;
    }
    const chain = editor.chain();
    if (!range && !touched.current) chain.focus("end");
    else chain.focus();
    if (range) chain.deleteRange(range);
    if (plan.action === "replace")
      chain.command(({ tr }) => {
        const drop = new Set(plan.replaced.map((m) => `${m.kind}:${m.id}`));
        const spots: { from: number; to: number }[] = [];
        tr.doc.descendants((node, pos) => {
          if (node.type.name !== "ref" || !drop.has(`${node.attrs.kind}:${node.attrs.id}`)) return;
          spots.push(tagSpan(tr.doc, pos, node.nodeSize));
        });
        for (const spot of spots.reverse()) tr.delete(spot.from, spot.to);
        return true;
      });
    chain
      .insertContent([
        { type: "ref", attrs: { ...mention } },
        { type: "text", text: " " },
      ])
      .run();
    return plan;
  };

  useImperativeHandle(
    ref,
    () => ({
      focus: () => editor?.commands.focus(touched.current ? undefined : "end"),
      insert: (mention) => place(mention),
      pickMention: (mention) => {
        const state = editor ? SuggestionPluginKey.getState(editor.state) : null;
        const range = state?.active ? (state.range as { from: number; to: number }) : undefined;
        return place(mention, range);
      },
      remove: (match) => {
        if (!editor) return;
        const spots: { from: number; to: number }[] = [];
        editor.state.doc.descendants((node, pos) => {
          const { kind, id, label } = node.attrs as Record<string, string>;
          if (node.type.name === "ref" && kind && isMentionKind(kind) && match({ kind, id, label }))
            spots.push(tagSpan(editor.state.doc, pos, node.nodeSize));
        });
        if (!spots.length) return;
        const tr = editor.state.tr;
        for (const spot of spots.reverse()) tr.delete(spot.from, spot.to);

        files.current = filesOf(tr.doc);
        editor.view.dispatch(tr);
      },
      mentions: () => (editor ? mentionsOf(editor.state.doc) : []),
      closeMentionMenu: (dropQuery) => {
        if (!editor) return;
        const state = SuggestionPluginKey.getState(editor.state);
        if (dropQuery && state?.active) editor.chain().focus().deleteRange(state.range).run();
        exitSuggestion(editor.view, SuggestionPluginKey);
      },
      type: (text) => editor?.chain().focus().insertContent(text).run(),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor],
  );

  return (
    <div
      ref={host}
      className="w-full min-w-0 flex-1"
      data-slot="input-group-control"

      onMouseDown={(event) => {
        if (event.target === host.current) {
          event.preventDefault();
          editor?.commands.focus("end");
        }
      }}
    >
      <EditorContent editor={editor} />
      {name ? <input type="hidden" name={name} value={value} /> : null}
    </div>
  );
});
