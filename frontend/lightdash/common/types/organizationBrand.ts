// @ts-nocheck




export type OrganizationBrandLogo = {



    type: string;




    theme: string | null;
    url: string;



    format: string | null;
};

export type OrganizationBrandColor = {
    hex: string;



    type: string;
    brightness: number | null;
};

export type OrganizationBrandFont = {
    name: string;



    type: string;
    origin: string | null;
};

export type OrganizationBrand = {



    organizationUuid: string;



    domain: string;
    name: string | null;
    description: string | null;
    logos: OrganizationBrandLogo[];
    colors: OrganizationBrandColor[];
    fonts: OrganizationBrandFont[];
    updatedAt: Date;
};

export type UpdateOrganizationBrandRequest = {



    domain: string;
};






export type SaveOrganizationBrandRequest = {
    domain: string;
    name: string | null;
    description: string | null;
    logos: OrganizationBrandLogo[];
    colors: OrganizationBrandColor[];
    fonts: OrganizationBrandFont[];
};

export type ApiOrganizationBrandResponse = {
    status: 'ok';
    results: OrganizationBrand | null;
};
