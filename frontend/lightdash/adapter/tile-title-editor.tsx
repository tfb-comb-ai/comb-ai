"use client";
import {
  ActionIcon,
  Box,
  Button,
  ColorInput,
  Group,
  Input,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import { IconItalic, IconUnderline, IconX } from "@tabler/icons-react";
import { useState } from "react";
import { biTranslate, useBiLocale } from "./i18n";
import {
  ALIGNS,
  DEFAULT_WEIGHT,
  FONT_KEYS,
  FONT_SIZE,
  WEIGHTS,
  isHexColor,
  readTitleStyle,
  resolveTitle,
  storedTitleStyle,
  titleStyleCss,
  type FontKey,
  type TitleStyle,
} from "./tile-title";

export type TitleEditorValue = {

  title: string;
  hideTitle: boolean;
  titleStyle: TitleStyle | undefined;
};

const SWATCHES = [
  "#18181b",
  "#6b7280",
  "#dc2626",
  "#ea580c",
  "#ca8a04",
  "#16a34a",
  "#0891b2",
  "#2563eb",
  "#7c3aed",
  "#db2777",
];
const t = (key: string, params?: Record<string, unknown>) =>
  biTranslate(`lightdash:${key}`, params);






export function TileTitleEditor({
  value,
  onChange,
  original,
  canHide = false,
  disabled = false,
}: {
  value: TitleEditorValue;
  onChange: (patch: Partial<TitleEditorValue>) => void;
  original?: string;
  canHide?: boolean;
  disabled?: boolean;
}) {
  useBiLocale();
  const style = readTitleStyle({ titleStyle: value.titleStyle });
  const hasOriginal = original !== undefined;

  const [custom, setCustom] = useState(!hasOriginal || value.title.trim() !== "");
  const [colorText, setColorText] = useState(style.color ?? "");
  const off = disabled || (canHide && value.hideTitle);
  const setStyle = (patch: Record<string, unknown>) =>
    onChange({ titleStyle: storedTitleStyle({ ...style, ...patch }) });
  const size = style.fontSize ?? FONT_SIZE.default;
  const shown = resolveTitle(custom ? value.title : (original ?? ""), original) || "—";

  return (
    <Stack gap="sm">
      {canHide && (
        <Switch
          size="xs"
          label={t("ui_show_title_9caea073")}
          checked={!value.hideTitle}
          disabled={disabled}
          onChange={(e) => onChange({ hideTitle: !e.currentTarget.checked })}
        />
      )}

      {hasOriginal && (
        <Switch
          size="xs"
          label={t("tile_title_editor_original")}
          description={t("tile_title_editor_original_hint", { v0: original || "—" })}
          checked={!custom}
          disabled={off}
          onChange={(e) => {
            const useOriginal = e.currentTarget.checked;
            setCustom(!useOriginal);

            onChange({ title: useOriginal ? "" : (original ?? "") });
          }}
        />
      )}
      {custom && (
        <TextInput
          size="xs"
          label={hasOriginal ? t("tile_title_editor_custom") : t("ui_title_eaf7576f")}
          description={hasOriginal ? t("tile_title_editor_custom_hint") : undefined}
          placeholder={original || undefined}
          value={value.title}
          disabled={off}
          onChange={(e) => onChange({ title: e.currentTarget.value })}
        />
      )}

      <Input.Wrapper size="xs" label={t("ui_font_size_1e357029")}>
        <Group gap="md" mt={4} wrap="nowrap">
          <NumberInput
            w={96}
            size="xs"
            suffix=" px"
            min={FONT_SIZE.min}
            max={FONT_SIZE.max}
            clampBehavior="strict"
            allowDecimal={false}
            value={size}
            disabled={off}
            onChange={(next) => typeof next === "number" && setStyle({ fontSize: next })}
          />
          <Slider
            flex={1}
            min={FONT_SIZE.min}
            max={FONT_SIZE.max}
            value={size}
            disabled={off}
            label={(v) => `${v}px`}
            onChange={(next) => setStyle({ fontSize: next })}
          />
        </Group>
      </Input.Wrapper>

      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <Select
          label={t("tile_title_editor_font")}
          size="xs"
          allowDeselect={false}
          disabled={off}
          value={style.fontFamily ?? "default"}
          data={[
            { value: "default", label: t("tile_title_editor_font_default") },
            ...FONT_KEYS.map((key) => ({ value: key, label: t(`tile_title_editor_font_${key}`) })),
          ]}
          onChange={(next) =>
            setStyle({ fontFamily: next === "default" ? undefined : (next as FontKey) })
          }
        />
        <Input.Wrapper size="xs" label={t("tile_title_editor_weight")}>
          <SegmentedControl
            fullWidth
            size="xs"
            mt={4}
            disabled={off}
            value={String(style.fontWeight ?? DEFAULT_WEIGHT)}
            onChange={(next) => setStyle({ fontWeight: Number(next) })}
            data={WEIGHTS.map((w) => ({
              value: String(w),
              label:
                w === 400
                  ? t("tile_title_editor_weight_regular")
                  : w === 700
                    ? t("ui_bold_d045425d")
                    : t("tile_title_editor_weight_semibold"),
            }))}
          />
        </Input.Wrapper>
        <Input.Wrapper size="xs" label={t("tile_title_editor_align")}>
          <SegmentedControl
            fullWidth
            size="xs"
            mt={4}
            disabled={off}
            value={style.align ?? "left"}
            onChange={(next) => setStyle({ align: next })}
            data={ALIGNS.map((a) => ({ value: a, label: t(`tile_title_editor_align_${a}`) }))}
          />
        </Input.Wrapper>
        <Input.Wrapper size="xs" label={t("ui_style_f27c976e")}>
          <Group gap="xs" mt={4}>
            <ActionIcon
              size="lg"
              variant={style.italic ? "filled" : "default"}
              aria-label={t("ui_italic_3714fe26")}
              aria-pressed={!!style.italic}
              disabled={off}
              onClick={() => setStyle({ italic: style.italic ? undefined : true })}
            >
              <IconItalic size={16} />
            </ActionIcon>
            <ActionIcon
              size="lg"
              variant={style.underline ? "filled" : "default"}
              aria-label={t("ui_underline_4f2f8c44")}
              aria-pressed={!!style.underline}
              disabled={off}
              onClick={() => setStyle({ underline: style.underline ? undefined : true })}
            >
              <IconUnderline size={16} />
            </ActionIcon>
          </Group>
        </Input.Wrapper>
      </SimpleGrid>

      <ColorInput
        label={t("ui_color_a79767ed")}
        size="xs"
        format="hex"
        swatches={SWATCHES}
        swatchesPerRow={10}
        withEyeDropper={false}
        placeholder={t("ui_default_2ce33943")}
        disabled={off}
        value={colorText}

        onChange={(next) => {
          setColorText(next);
          if (next === "" || isHexColor(next)) setStyle({ color: next || undefined });
        }}
        rightSection={
          colorText ? (
            <ActionIcon
              size="sm"
              variant="subtle"
              aria-label={t("ui_reset_to_default_0dc541d5")}
              onClick={() => {
                setColorText("");
                setStyle({ color: undefined });
              }}
            >
              <IconX size={14} />
            </ActionIcon>
          ) : null
        }
      />

      <Box>
        <Group justify="space-between" mb={4}>
          <Text size="sm" fw={500}>
            {t("tile_title_editor_preview")}
          </Text>
          <Button
            size="compact-xs"
            variant="subtle"
            disabled={off || !value.titleStyle}
            onClick={() => {
              setColorText("");
              onChange({ titleStyle: undefined });
            }}
          >
            {t("tile_title_editor_reset_style")}
          </Button>
        </Group>
        <Box
          p="sm"
          style={{
            border: "1px dashed var(--mantine-color-gray-5)",
            borderRadius: 8,
            overflow: "hidden",
            opacity: off ? 0.5 : 1,
          }}
        >
          <Text
            component="div"
            style={{
              fontSize: `${FONT_SIZE.default}px`,
              fontWeight: 600,
              lineHeight: 1.4,
              ...titleStyleCss(style),
            }}
          >
            {shown}
          </Text>
        </Box>
      </Box>
    </Stack>
  );
}
