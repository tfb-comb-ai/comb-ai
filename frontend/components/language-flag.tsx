import { LOCALE_OPTIONS, type Locale } from "@/i18n/config";


export function LanguageFlag({ locale }: { locale: Locale }) {
  const flag = LOCALE_OPTIONS[locale].flag;
  return (
    <svg
      viewBox="0 0 60 40"
      aria-hidden="true"
      data-flag={flag}
      className="h-4 w-6 shrink-0 overflow-hidden rounded-[2px]"
    >
      {flag === "GB" && (
        <>
          <path fill="#012169" d="M0 0h60v40H0z" />
          <path stroke="#fff" strokeWidth="9" d="m0 0 60 40M60 0 0 40" />
          <path stroke="#c8102e" strokeWidth="3" d="m0 0 60 40M60 0 0 40" />
          <path stroke="#fff" strokeWidth="13" d="M30 0v40M0 20h60" />
          <path stroke="#c8102e" strokeWidth="7" d="M30 0v40M0 20h60" />
        </>
      )}
      {flag === "CN" && (
        <>
          <path fill="#de2910" d="M0 0h60v40H0z" />
          <g fill="#ffde00">
            <path d="m10 6 1.5 4.6h4.8l-3.9 2.8 1.5 4.6-3.9-2.8L6.1 18l1.5-4.6-3.9-2.8h4.8z" />
            <path d="m19 3 .6 1.7h1.8L20 5.8l.5 1.7-1.5-1-1.5 1 .6-1.7-1.5-1.1h1.8zm5 6 .6 1.7h1.8L25 11.8l.5 1.7-1.5-1-1.5 1 .6-1.7-1.5-1.1h1.8zm0 7 .6 1.7h1.8L25 18.8l.5 1.7-1.5-1-1.5 1 .6-1.7-1.5-1.1h1.8zm-5 5 .6 1.7h1.8L20 23.8l.5 1.7-1.5-1-1.5 1 .6-1.7-1.5-1.1h1.8z" />
          </g>
        </>
      )}
      {flag === "JP" && (
        <>
          <path fill="#fff" d="M0 0h60v40H0z" />
          <circle fill="#bc002d" cx="30" cy="20" r="11" />
        </>
      )}
      {flag === "KR" && (
        <>
          <path fill="#fff" d="M0 0h60v40H0z" />
          <g transform="rotate(33 30 20)">
            <circle fill="#cd2e3a" cx="30" cy="20" r="10" />
            <path fill="#0047a0" d="M20 20a10 10 0 0 0 20 0 5 5 0 0 1-10 0 5 5 0 0 0-10 0" />
            <g stroke="#111" strokeWidth="1.7">
              <path d="M10 14v12m3-12v12m3-12v12M44 14v5m0 2v5m3-12v5m0 2v5m3-12v5m0 2v5" />
              <path
                transform="rotate(-66 30 20)"
                d="M10 14v12m3-12v5m0 2v5m3-12v12M44 14v5m0 2v5m3-12v12m3-12v5m0 2v5"
              />
            </g>
          </g>
        </>
      )}
      {flag === "FR" && (
        <>
          <path fill="#fff" d="M0 0h60v40H0z" />
          <path fill="#002654" d="M0 0h20v40H0z" />
          <path fill="#ed2939" d="M40 0h20v40H40z" />
        </>
      )}
      {flag === "DE" && (
        <>
          <path fill="#ffce00" d="M0 0h60v40H0z" />
          <path fill="#000" d="M0 0h60v13.33H0z" />
          <path fill="#d00" d="M0 13.33h60v13.34H0z" />
        </>
      )}
      {flag === "ES" && (
        <>
          <path fill="#aa151b" d="M0 0h60v40H0z" />
          <path fill="#f1bf00" d="M0 10h60v20H0z" />
          <path fill="#aa151b" d="M14 17h6v8h-6z" />
          <path fill="#f1bf00" d="M15 18h4v3h-4z" />
        </>
      )}
      {flag === "BR" && (
        <>
          <path fill="#009739" d="M0 0h60v40H0z" />
          <path fill="#ffdf00" d="m30 4 25 16-25 16L5 20z" />
          <circle fill="#002776" cx="30" cy="20" r="10" />
          <path stroke="#fff" strokeWidth="2" fill="none" d="M21 17q9-1 18 8" />
        </>
      )}
    </svg>
  );
}
