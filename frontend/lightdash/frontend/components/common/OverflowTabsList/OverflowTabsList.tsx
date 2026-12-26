// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Box, Tabs, UnstyledButton, type BoxProps } from '@mantine/core';
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { clsx } from 'clsx';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type FC,
    type ReactNode,
} from 'react';
import MantineIcon from '../MantineIcon';
import classes from './OverflowTabsList.module.css';

type Props = BoxProps & {

    children: ReactNode;
};


const SCROLL_STEP_RATIO = 0.8;


const EDGE_TOLERANCE_PX = 2;







const OverflowTabsList: FC<Props> = ({ children, className, ...boxProps }) => {
const shuziBiLocale = shuziBiUseLocale();

    const listRef = useRef<HTMLDivElement>(null);
    const [edges, setEdges] = useState({ start: false, end: false });

    const measure = useCallback(() => {
        const list = listRef.current;
        if (!list) return;
        const start = list.scrollLeft > EDGE_TOLERANCE_PX;
        const end =
            list.scrollLeft + list.clientWidth <
            list.scrollWidth - EDGE_TOLERANCE_PX;

        setEdges((prev) =>
            prev.start === start && prev.end === end ? prev : { start, end },
        );
    }, []);



    useEffect(measure);

    useEffect(() => {
        const list = listRef.current;
        if (!list) return;


        const active = list.querySelector<HTMLElement>('[data-active]');
        if (active) {
            const start = active.offsetLeft - list.offsetLeft;
            const end = start + active.offsetWidth;
            if (start < list.scrollLeft) list.scrollLeft = start;
            else if (end > list.scrollLeft + list.clientWidth)
                list.scrollLeft = end - list.clientWidth;
        }
        const observer = new ResizeObserver(measure);
        observer.observe(list);
        list.addEventListener('scroll', measure, { passive: true });
        return () => {
            observer.disconnect();
            list.removeEventListener('scroll', measure);
        };
    }, [measure]);

    const step = (direction: -1 | 1) => {
        const list = listRef.current;
        if (!list) return;
        list.scrollBy({
            left: direction * list.clientWidth * SCROLL_STEP_RATIO,
            behavior: 'smooth',
        });
    };

    return (
        <Box className={clsx(classes.wrapper, className)} {...boxProps}>
            <Box className={classes.viewport}>
                <Tabs.List ref={listRef} className={classes.list}>
                    {children}
                </Tabs.List>
                {edges.start && (
                    <Box className={classes.fadeStart}>
                        <UnstyledButton
                            className={classes.arrow}
                            aria-label={shuziBiTranslate("lightdash:ui_scroll_tabs_left_fe534153")}
                            onClick={() => step(-1)}
                        >
                            <MantineIcon
                                icon={IconChevronLeft}
                                size={14}
                                color="dimmed"
                            />
                        </UnstyledButton>
                    </Box>
                )}
                {edges.end && (
                    <Box className={classes.fadeEnd}>
                        <UnstyledButton
                            className={classes.arrow}
                            aria-label={shuziBiTranslate("lightdash:ui_scroll_tabs_right_0545a896")}
                            onClick={() => step(1)}
                        >
                            <MantineIcon
                                icon={IconChevronRight}
                                size={14}
                                color="dimmed"
                            />
                        </UnstyledButton>
                    </Box>
                )}
            </Box>
        </Box>
    );
};

export default OverflowTabsList;
