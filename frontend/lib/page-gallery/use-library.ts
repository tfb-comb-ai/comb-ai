"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { usePageStyle } from "@/lib/assistant/page-style";
import { MINE } from "@/lib/assistant/transport";
import { fetchPageStatics } from "@/lib/page-kit";

import { usePageGallery, useMyTemplates } from "./hooks";
import { categoryOf, type LibraryItem } from "./library";
import { demoPage, examplePage, templatePage } from "./pages";

export type Entry = {
  item: LibraryItem;
  html: string | null;
  swatches?: string[];

  key?: string;
};


export const DEMO_COMPONENTS = (demoPage("light").match(/\bdata-sz=/g) ?? []).length;


const firstSentence = (text: string) => text.split(/(?<=[。；])/)[0] ?? text;





export function useLibrary({ gallery: wantGallery = true }: { gallery?: boolean } = {}) {
  const statics = useQuery({
    queryKey: ["page-statics"],
    queryFn: fetchPageStatics,
    staleTime: Infinity,
  }).data;
  const gallery = usePageGallery(wantGallery).data;
  const mine = useMyTemplates().data;
  const picked = usePageStyle();
  return useMemo(() => {
    const styleList = statics?.styles ?? [];
    const previewStyle =
      (picked && styleList.some((s) => s.id === picked) ? picked : null) ??
      styleList[0]?.id ??
      "light";
    const styles: Entry[] = styleList.map((style) => ({
      item: {
        kind: "style",
        id: style.id,
        name: style.name,
        description: style.description,
        source: "official",
        tags: style.tags ?? [],
        dark: style.dark,
      },
      html: demoPage(style.id),
      swatches: style.swatches,
    }));
    const skeleton = new Map((gallery?.templates ?? []).map((t) => [t.id, t]));
    const analyses: Entry[] = [
      ...(statics?.analyses ?? []).map((t): Entry => ({
        item: {
          kind: "analysis",
          id: t.id,
          name: t.name,
          description: t.description,
          source: "official",
          tags: [],
        },
        html: skeleton.has(t.id) ? templatePage(skeleton.get(t.id)!.html, previewStyle) : null,
      })),
      ...(Array.isArray(mine) ? mine : []).map((t): Entry => ({
        item: {
          kind: "analysis",
          id: `${MINE}${t.id}`,
          name: t.name,
          description: t.description,
          source: "mine",
          tags: [],
        },
        html: templatePage(t.html, previewStyle),
      })),
    ];
    const examples = new Map((gallery?.examples ?? []).map((e) => [e.key, e.example]));
    const components: Entry[] = (statics?.components ?? []).map((c) => {
      const key = `${c.id}@${c.version}`;
      const example = examples.get(key);
      return {
        item: {
          kind: "component",
          id: c.id,
          name: c.name ?? c.id,
          description: firstSentence(c.description ?? ""),
          source: "official",
          tags: [categoryOf(c.id)],
        },
        html: example ? examplePage(example, previewStyle) : null,
        key,
      };
    });
    return {
      styles,
      analyses,
      components,
      methods: skeleton,
      defaultStyle: styleList[0]?.id ?? null,
      picked,
      ready: !!statics,
    };
  }, [statics, gallery, mine, picked]);
}
