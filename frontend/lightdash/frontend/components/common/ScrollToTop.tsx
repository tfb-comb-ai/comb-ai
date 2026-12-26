// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { ActionIcon, Affix, Transition } from '@mantine/core';
import { IconArrowUp } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineIcon from './MantineIcon';

type ScrollToTopProps = {



    show: boolean;



    scrollContainer?: HTMLElement | null;



    bottom?: number;
};





export const ScrollToTop: FC<ScrollToTopProps> = ({
    show,
    scrollContainer,
    bottom = 24,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const handleScrollToTop = () => {
        if (!scrollContainer) {
            window.scrollTo({
                top: 0,
                behavior: 'smooth',
            });
        } else {
            scrollContainer.scrollTo({
                top: 0,
                behavior: 'smooth',
            });
        }
    };

    return (
        <Affix position={{ bottom, right: 34 }} zIndex={50}>
            <Transition transition="slide-up" mounted={show}>
                {(transitionStyles) => (
                    <ActionIcon
                        size={40}
                        radius="xl"
                        variant="default"
                        color="gray"
                        style={transitionStyles}
                        onClick={handleScrollToTop}
                        aria-label={shuziBiTranslate("lightdash:ui_scroll_to_top_5a8f2f7f")}
                    >
                        <MantineIcon icon={IconArrowUp} />
                    </ActionIcon>
                )}
            </Transition>
        </Affix>
    );
};
