// @ts-nocheck
import { useEffect, useState, type FC, type ReactNode } from 'react';
import { registryAssetUrl } from '../utils/registryAssetUrl';

type Props = {
    path: string;
    alt: string;
    className?: string;

    fallback: ReactNode;
    onLoadError?: () => void;
};




const RegistryAssetImage: FC<Props> = ({
    path,
    alt,
    className,
    fallback,
    onLoadError,
}) => {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [path]);
    if (failed) return <>{fallback}</>;
    return (
        <img
            src={registryAssetUrl(path)}
            alt={alt}
            className={className}
            onError={() => {
                setFailed(true);
                onLoadError?.();
            }}
        />
    );
};

export default RegistryAssetImage;
