// @ts-nocheck




export type DataAppVizConfigOptionType =
    | 'boolean'
    | 'select'
    | 'number'
    | 'text'
    | 'color';


export type DataAppVizConfigOption =
    | {
          type: 'boolean';
          name: string;
          label: string;
          group?: string;
          default: boolean;
      }
    | {
          type: 'select';
          name: string;
          label: string;
          group?: string;
          choices: { value: string; label: string }[];
          default: string;
      }
    | {
          type: 'number';
          name: string;
          label: string;
          group?: string;
          default: number;
          min?: number;
          max?: number;
      }
    | {
          type: 'text';
          name: string;
          label: string;
          group?: string;
          default: string;
      }
    | {
          type: 'color';
          name: string;
          label: string;
          group?: string;
          default: string;
      };


export type DataAppVizOptionValue = boolean | number | string;








export type DataAppVizPaletteDeclaration = {

    group?: string;
};
