// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { DragDropContext, Draggable, Droppable } from '@hello-pangea/dnd';
import {
    ECHARTS_DEFAULT_COLORS,
    getItemId,
    getItemLabelWithoutTableName,
    isField,
    isTableCalculation,
    type Metric,
    type TableCalculation,
} from '@lightdash/common';
import { Box, Grid, Group, Stack, Switch, Text, Tooltip } from '@mantine/core';
import { IconHelpCircle } from '@tabler/icons-react';
import FieldSelect from '../../common/FieldSelect';
import MantineIcon from '../../common/MantineIcon';
import { NumberInput } from '../../common/NumberInput';
import { isTreemapVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import ColorSelector from '../ColorSelector';
import { Config } from '../common/Config';
import { GrabIcon } from '../common/GrabIcon';
import classes from './DndList.module.css';
import { DraggablePortalHandler } from './DraggablePortalHandler';

export const Layout: React.FC = () => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig, itemsMap } = useVisualizationContext();

    if (!isTreemapVisualizationConfig(visualizationConfig)) return null;

    const numericMetrics = Object.values(visualizationConfig.numericMetrics);

    const {
        groupFieldIds,
        groupReorder,

        selectedSizeMetric,
        sizeMetricChange,

        useDynamicColors,
        toggleDynamicColors,
        selectedColorMetric,
        colorMetricChange,
        startColor,
        endColor,
        onStartColorChange,
        onEndColorChange,
        startColorThreshold,
        setStartColorThreshold,
        endColorThreshold,
        setEndColorThreshold,
    } = visualizationConfig.chartConfig;

    const orderedDimensions = !itemsMap
        ? null
        : groupFieldIds
              .filter((id) => id !== null && id !== undefined)
              .filter((id) => itemsMap[id])
              .map((dimensionId, index) => {
                  const dimension = itemsMap[dimensionId];

                  return (
                      <Draggable
                          key={dimensionId}
                          index={index}
                          draggableId={dimensionId}
                      >
                          {(provided, snapshot) => (
                              <DraggablePortalHandler snapshot={snapshot}>
                                  <Group
                                      wrap="nowrap"
                                      gap="xs"
                                      ref={provided.innerRef}
                                      {...provided.draggableProps}
                                      className={`${classes.item} ${
                                          snapshot.isDragging
                                              ? classes.itemDragging
                                              : ''
                                      }`}
                                      style={{
                                          ...provided.draggableProps.style,
                                      }}
                                  >
                                      <Box className={classes.dragHandle}>
                                          <GrabIcon
                                              dragHandleProps={
                                                  provided.dragHandleProps
                                              }
                                          />
                                      </Box>
                                      <Text size="xs">
                                          {getItemLabelWithoutTableName(
                                              dimension,
                                          )}
                                      </Text>
                                  </Group>
                              </DraggablePortalHandler>
                          )}
                      </Draggable>
                  );
              });

    return (
        <Stack>
            <Config>
                <Config.Section>
                    <Group gap="xs">
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_dimension_hierarchy_f88c36bc" /></Config.Heading>
                        <Tooltip
                            maw={350}
                            label={shuziBiTranslate("lightdash:ui_drag_and_drop_your_dimensions_to_order_them_hierarchically_7d1dabb6")}
                        >
                            <MantineIcon
                                icon={IconHelpCircle}
                                size="md"
                                display="inline"
                                color="gray"
                            />
                        </Tooltip>
                    </Group>
                    <DragDropContext
                        onDragEnd={({ destination, source }) => {
                            if (!destination) return;
                            groupReorder({
                                from: source.index,
                                to: destination.index,
                            });
                        }}
                    >
                        <Droppable droppableId="dnd-list" direction="vertical">
                            {(provided) => (
                                <div
                                    ref={provided.innerRef}
                                    {...provided.droppableProps}
                                >
                                    {orderedDimensions}
                                    {provided.placeholder}
                                </div>
                            )}
                        </Droppable>
                    </DragDropContext>
                </Config.Section>
            </Config>

            <Config>
                <Config.Section>
                    <Group gap="xs">
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_size_metric_a306743b" /></Config.Heading>
                        <Tooltip
                            maw={350}
                            label={shuziBiTranslate("lightdash:ui_determines_how_large_each_block_is_81ac402b")}
                        >
                            <MantineIcon
                                icon={IconHelpCircle}
                                size="md"
                                display="inline"
                                color="gray"
                            />
                        </Tooltip>
                    </Group>
                    <Group>
                        <FieldSelect<Metric | TableCalculation>
                            placeholder={shuziBiTranslate("lightdash:ui_select_metric_d2985939")}
                            disabled={numericMetrics.length === 0}
                            item={selectedSizeMetric}
                            items={numericMetrics}
                            onChange={(newField) => {
                                if (newField && isField(newField))
                                    sizeMetricChange(getItemId(newField));
                                else if (
                                    newField &&
                                    isTableCalculation(newField)
                                )
                                    sizeMetricChange(newField.name);
                                else sizeMetricChange(null);
                            }}
                            hasGrouping
                        />
                    </Group>
                </Config.Section>
            </Config>

            <Config>
                <Config.Section>
                    <Group gap="xs">
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_color_metric_a0d94b2b" /></Config.Heading>
                        <Tooltip
                            maw={350}
                            label={shuziBiTranslate("lightdash:ui_dynamically_set_the_color_of_the_nodes_based_on_a_metric_if_not_set_the_treemap_will_use_a_default_color_scheme_3332635f")}
                        >
                            <MantineIcon
                                icon={IconHelpCircle}
                                size="md"
                                display="inline"
                                color="gray"
                            />
                        </Tooltip>
                        <Switch
                            size="xs"
                            checked={useDynamicColors}
                            onChange={toggleDynamicColors}
                        />
                    </Group>
                    {useDynamicColors ? (
                        <Stack gap="xs">
                            <FieldSelect<Metric | TableCalculation>
                                placeholder={shuziBiTranslate("lightdash:ui_select_metric_d2985939")}
                                disabled={numericMetrics.length === 0}
                                item={selectedColorMetric}
                                items={numericMetrics}
                                onChange={(newField) => {
                                    if (newField && isField(newField))
                                        colorMetricChange(getItemId(newField));
                                    else if (
                                        newField &&
                                        isTableCalculation(newField)
                                    )
                                        colorMetricChange(newField.name);
                                    else colorMetricChange(null);
                                }}
                                hasGrouping
                            />
                            <Grid align="center" gap="xs">
                                <Grid.Col span={3}>
                                    <Config.Label><ShuziBiText i18nKey="lightdash:ui_min_color_7a21c614" /></Config.Label>
                                </Grid.Col>
                                <Grid.Col span={1}>
                                    <ColorSelector
                                        color={startColor}
                                        swatches={ECHARTS_DEFAULT_COLORS}
                                        withAlpha
                                        onColorChange={onStartColorChange}
                                    />
                                </Grid.Col>
                                <Grid.Col span={8}>
                                    <Group gap="xs" justify="flex-end">
                                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_threshold_698ba835" /></Config.Label>
                                        <NumberInput
                                            size="xs"
                                            value={startColorThreshold}
                                            onNumberChange={
                                                setStartColorThreshold
                                            }
                                            hideControls={true}
                                            decimalScale={2}
                                            fixedDecimalScale
                                            placeholder={shuziBiTranslate("lightdash:ui_auto_per_level_a2ac3cd4")}
                                        />
                                    </Group>
                                </Grid.Col>
                                <Grid.Col span={3}>
                                    <Config.Label><ShuziBiText i18nKey="lightdash:ui_max_color_adca7455" /></Config.Label>
                                </Grid.Col>
                                <Grid.Col span={1}>
                                    <ColorSelector
                                        color={endColor}
                                        swatches={ECHARTS_DEFAULT_COLORS}
                                        withAlpha
                                        onColorChange={onEndColorChange}
                                    />
                                </Grid.Col>
                                <Grid.Col span={8}>
                                    <Group
                                        wrap="nowrap"
                                        w="100%"
                                        gap="xs"
                                        justify="flex-end"
                                    >
                                        <Config.Label><ShuziBiText i18nKey="lightdash:ui_threshold_698ba835" /></Config.Label>
                                        <NumberInput
                                            size="xs"
                                            value={endColorThreshold}
                                            onNumberChange={
                                                setEndColorThreshold
                                            }
                                            hideControls={true}
                                            decimalScale={2}
                                            fixedDecimalScale
                                            placeholder={shuziBiTranslate("lightdash:ui_auto_per_level_a2ac3cd4")}
                                        />
                                    </Group>
                                </Grid.Col>
                            </Grid>
                        </Stack>
                    ) : null}
                </Config.Section>
            </Config>
        </Stack>
    );
};
