"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useRef, useState } from "react";
import { ImageUp, Save } from "lucide-react";
import { Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";

import { BrandGlyph } from "@/components/brand/brand-mark";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import {
  BRAND_PRESETS,
  CUSTOM_LOGO_ACCEPT,
  CUSTOM_LOGO_MAX_BYTES,
  customLogoUrl,
  type BrandLogoId,
} from "@/lib/brand";
import {
  useDeleteCustomLogo,
  useSaveSystemBranding,
  useSystemBranding,
  useUploadCustomLogo,
} from "@/lib/hooks";
import { cn } from "@/lib/utils";

const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]);


export default function SystemBrandingPage() {
  const { locale: uiLocale } = useLocale();

  const setting = useSystemBranding();
  const save = useSaveSystemBranding();
  const upload = useUploadCustomLogo();
  const remove = useDeleteCustomLogo();
  const fileInput = useRef<HTMLInputElement>(null);
  const [choice, setChoice] = useState<BrandLogoId>("comb");

  const saved = setting.data?.logo;
  const version = setting.data?.custom_version ?? null;
  const hasCustom = version !== null;

  useEffect(() => {
    if (saved) setChoice(saved);
  }, [saved]);

  const names: Record<BrandLogoId, [string, string]> = {
    comb: [translate("host:m_5db7f1c0f5b2"), translate("host:m_8df3d14185bf")],
    seal: [translate("host:m_361503ba11c3"), translate("host:m_3055b5f0548e")],
    shuzi: [translate("host:m_60b671332ac4"), translate("host:m_240e03b9a197")],
    custom: [translate("host:m_0dc111847321"), translate("host:m_aa92c6a819bb")],
  };

  const fail = (title: string, error?: unknown) =>
    toast.error(title, {
      description: error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
    });

  const onFile = (file: File | undefined) => {
    if (!file) return;

    if (!ALLOWED_TYPES.has(file.type)) return void toast.error(translate("host:m_ac62b3f1b53b"));
    if (file.size > CUSTOM_LOGO_MAX_BYTES)
      return void toast.error(translate("host:m_ab1585ad088b"));
    upload.mutate(file, {
      onSuccess: () => {

        setChoice("custom");
        toast.success(translate("host:m_ea45357dae75"));
      },
      onError: (error) => fail(translate("host:m_2a1aa07b1f9b"), error),
    });
  };

  const onRemove = () =>
    remove.mutate(undefined, {
      onSuccess: () => toast.success(translate("host:m_c66dd422d85f")),
      onError: (error) => fail(translate("host:m_2a1aa07b1f9b"), error),
    });

  const submit = () =>
    save.mutate(
      { logo: choice },
      {
        onSuccess: () => toast.success(translate("host:m_24cce3e4825b")),
        onError: (error) => fail(translate("host:m_6309a3bb5ba4"), error),
      },
    );

  const options: BrandLogoId[] = [...BRAND_PRESETS, "custom"];

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_4e06e07425b5")}
        description={translate("host:m_27f26b0aad7c")}
        actions={
          <Button
            size="sm"
            onClick={submit}
            disabled={setting.isLoading || save.isPending || choice === saved}
          >
            <Save />
            {save.isPending ? translate("host:m_a1a1720d3eb5") : translate("host:m_a3030bf8f16d")}
          </Button>
        }
      />

      {setting.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{translate("host:m_67834d155e13")}</CardTitle>
            </CardHeader>
            <CardContent>
              <RadioGroup
                value={choice}
                onValueChange={(value) => setChoice(value as BrandLogoId)}
                aria-label={translate("host:m_67834d155e13")}
                className="grid gap-3 sm:grid-cols-2"
              >
                {options.map((id) => {
                  const disabled = id === "custom" && !hasCustom;
                  const [name, description] = names[id];
                  return (
                    <div
                      key={id}
                      data-logo-option={id}
                      className={cn(
                        "flex gap-3 rounded-lg border p-4 transition-colors",
                        choice === id ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                        disabled && "opacity-90",
                      )}
                    >
                      <RadioGroupItem
                        id={`brand-${id}`}
                        value={id}
                        disabled={disabled}
                        className="mt-1"
                      />
                      <label htmlFor={`brand-${id}`} className="min-w-0 flex-1 cursor-pointer">
                        <span className="flex items-center gap-3">
                          <span className="bg-muted flex size-14 items-center justify-center rounded-md">
                            {id === "custom" && !hasCustom ? (
                              <ImageUp className="text-muted-foreground size-5" />
                            ) : (
                              <BrandGlyph logo={id} customVersion={version} size={32} />
                            )}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-medium">
                              {name}
                              {id === "comb" && (
                                <span className="text-muted-foreground ml-2 text-xs font-normal">
                                  {translate("host:m_844b8cc8dff7")}
                                </span>
                              )}
                            </span>
                            <span className="text-muted-foreground block text-xs leading-relaxed">
                              {id === "custom" && !hasCustom
                                ? translate("host:m_d549350eb409")
                                : description}
                            </span>
                          </span>
                        </span>
                      </label>
                      {id === "custom" && (
                        <div className="flex shrink-0 flex-col items-end gap-2">
                          <input
                            ref={fileInput}
                            type="file"
                            accept={CUSTOM_LOGO_ACCEPT}
                            className="sr-only"
                            tabIndex={-1}
                            aria-label={translate("host:m_9fbb4750bb39")}
                            onChange={(event) => {
                              onFile(event.target.files?.[0]);
                              event.target.value = "";
                            }}
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={upload.isPending}
                            onClick={() => fileInput.current?.click()}
                          >
                            <ImageUp />
                            {upload.isPending
                              ? translate("host:m_403b055e56f5")
                              : hasCustom
                                ? translate("host:m_4c5bfb10fc88")
                                : translate("host:m_9fbb4750bb39")}
                          </Button>
                          {hasCustom && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={remove.isPending}
                              onClick={onRemove}
                            >
                              <Trash2 />
                              {translate("host:m_6135d4159e89")}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </RadioGroup>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{translate("host:m_aa611a3aea41")}</CardTitle>
            </CardHeader>
            <CardContent>
              <div
                role="group"
                aria-label={translate("host:m_aa611a3aea41")}
                className="flex flex-wrap items-center gap-4"
              >
                <Preview
                  caption={translate("host:m_0d04662a5da6")}
                  className="bg-background text-foreground border"
                >
                  <BrandGlyph logo={choice} customVersion={version} size={36} />
                </Preview>
                <Preview
                  caption={translate("host:m_fad2d8257771")}
                  className="bg-neutral-900 text-white"
                >
                  <BrandGlyph logo={choice} customVersion={version} size={36} />
                </Preview>
                <Preview
                  caption={translate("host:m_bc8efbbcb136")}
                  className="bg-muted text-foreground"
                >
                  {choice === "custom" && version ? (
                    <img
                      src={customLogoUrl(version)}
                      alt=""
                      width={16}
                      height={16}
                      className="size-4 object-contain"
                    />
                  ) : (
                    <BrandGlyph logo={choice} size={16} />
                  )}
                </Preview>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function Preview({
  caption,
  className,
  children,
}: {
  caption: string;
  className?: string;
  children: React.ReactNode;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <figure className="flex flex-col items-center gap-2">
      <div className={cn("flex h-20 w-32 items-center justify-center rounded-lg", className)}>
        {children}
      </div>
      <figcaption className="text-muted-foreground text-xs">{caption}</figcaption>
    </figure>
  );
}
