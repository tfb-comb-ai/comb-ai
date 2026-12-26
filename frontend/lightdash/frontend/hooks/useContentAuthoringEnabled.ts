// @ts-nocheck
import { useIsPhoneDevice } from './useIsPhoneDevice';


export const useContentAuthoringEnabled = () => !useIsPhoneDevice();
