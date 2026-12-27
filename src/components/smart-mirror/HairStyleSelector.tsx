import React from 'react';
import { AlertCircle, Check, Loader2, RefreshCw } from 'lucide-react';
import type { Language } from '../../types/pronto';
import {
  HAIR_STYLES_3D,
  type HairStyle3DDefinition,
  type HairStyle3DId,
} from '../../utils/smart-mirror/hairStyles';
import type { HairLoadStatus } from '../../utils/smart-mirror/HairStyleController';
import { SafeImage } from '../SafeImage';

export interface HairStyleSelectorProps {
  lang: Language;
  selectedStyleId: HairStyle3DId;
  loadStatus: HairLoadStatus;
  errorMessage?: string | null;
  styles?: readonly HairStyle3DDefinition[];
  onSelectStyle: (styleId: HairStyle3DId) => void;
  onRetry?: () => void;
  onBrowseByFaceShape?: () => void;
}

/**
 * Clean mobile-first 3D hairstyle selector matching PRONTO's existing design system.
 * Displays hairstyle name, front preview thumbnail, selected state, lazy-loading state,
 * and recoverable error state without ever restarting the camera or resetting face tracking.
 */
export const HairStyleSelector: React.FC<HairStyleSelectorProps> = ({
  lang,
  selectedStyleId,
  loadStatus,
  errorMessage,
  styles = HAIR_STYLES_3D,
  onSelectStyle,
  onRetry,
  onBrowseByFaceShape,
}) => {
  const isAr = lang === 'ar';

  return (
    <section className="flex flex-col gap-3" aria-label={isAr ? 'قصات ثلاثية الأبعاد' : '3D Hairstyles'}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="font-title text-title-md font-semibold text-light-on-surface truncate">
            {isAr ? 'اختر قصة 3D للمعاينة' : 'Choose a 3D hairstyle'}
          </h2>
        </div>

        {onBrowseByFaceShape && (
          <button
            type="button"
            onClick={onBrowseByFaceShape}
            className="font-label text-label-sm font-medium text-light-primary hover:underline whitespace-nowrap cursor-pointer"
          >
            {isAr ? 'حسب شكل الوجه' : 'By face shape'}
          </button>
        )}
      </div>

      {/* Mobile horizontal scroll rail -> Desktop 3-column grid */}
      <div className="flex gap-2.5 overflow-x-auto pb-2 sm:grid sm:grid-cols-3 sm:overflow-visible no-scrollbar">
        {styles.map((style) => {
          const isSelected = style.id === selectedStyleId;
          const isLoadingThis = isSelected && loadStatus === 'loading';
          const isErrorThis = isSelected && loadStatus === 'error';

          return (
            <button
              key={style.id}
              type="button"
              onClick={() => onSelectStyle(style.id)}
              aria-pressed={isSelected}
              aria-busy={isLoadingThis}
              className={`group relative shrink-0 w-32 sm:w-auto rounded-lg p-2 flex flex-col items-center gap-2 text-center border transition-colors cursor-pointer ${
                isSelected
                  ? isErrorThis
                    ? 'bg-light-error-container/30 border-light-error'
                    : 'bg-light-surface-container-high border-light-primary'
                  : 'bg-light-surface-container border-light-outline-variant hover:border-light-primary'
              }`}
            >
              <div className="relative w-full h-22 sm:h-24 rounded-md overflow-hidden bg-light-surface-container-low">
                <SafeImage
                  src={style.thumbnail}
                  fallbackSrc={style.fallbackThumbnail}
                  alt={style.name[lang]}
                  className="w-full h-full object-cover object-top"
                />

                {/* Selected indicator */}
                {isSelected && !isLoadingThis && !isErrorThis && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 end-1.5 w-6 h-6 rounded-full bg-light-primary text-light-on-primary flex items-center justify-center shadow-sm"
                  >
                    <Check className="w-3.5 h-3.5" strokeWidth={2.25} />
                  </span>
                )}

                {/* Lazy-loading indicator */}
                {isLoadingThis && (
                  <div className="absolute inset-0 bg-light-surface/75 flex flex-col items-center justify-center gap-1">
                    <Loader2
                      className="w-5 h-5 text-light-primary animate-spin"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <span className="font-label text-[11px] font-medium text-light-primary">
                      {isAr ? 'جاري التحميل...' : 'Loading 3D...'}
                    </span>
                  </div>
                )}

                {/* Error indicator */}
                {isErrorThis && (
                  <div className="absolute inset-0 bg-light-error-container/85 flex flex-col items-center justify-center gap-1 px-1.5">
                    <AlertCircle
                      className="w-5 h-5 text-light-on-error-container"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <span className="font-label text-[11px] font-medium text-light-on-error-container">
                      {isAr ? 'تعذر التحميل' : 'Load failed'}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-col items-center gap-0.5 w-full px-0.5">
                <span className="font-label text-label-sm font-semibold text-light-on-surface truncate w-full">
                  {style.shortName[lang]}
                </span>
                <span className="font-body text-[11px] text-light-on-surface-variant line-clamp-1 w-full">
                  {style.subtitle[lang]}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Recoverable asset error banner */}
      {loadStatus === 'error' && (
        <div
          role="alert"
          className="rounded-lg bg-light-error-container text-light-on-error-container px-3.5 py-2.5 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="font-body text-body-sm truncate">
              {errorMessage ||
                (isAr ? 'تعذر تحميل نموذج القصة ثلاثي الأبعاد.' : 'Could not load 3D hairstyle asset.')}
            </span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="shrink-0 min-h-[34px] px-3 py-1 rounded-md bg-light-primary text-light-on-primary font-label text-label-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{isAr ? 'إعادة المحاولة' : 'Retry'}</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
};
