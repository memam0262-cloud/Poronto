import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Box,
  CalendarCheck,
  Camera,
  CameraOff,
  CheckCircle2,
  Download,
  RefreshCw,
  RotateCcw,
  ScanFace,
  Sparkles,
  SwitchCamera,
  Upload,
} from 'lucide-react';
import { usePronto } from '../../context/ProntoContext';
import { HAIRSTYLES, MIRROR_AFTER_PREVIEW } from '../../data/prontoData';
import { FaceShape, FaceShapeRatios, StyleId } from '../../types/pronto';
import {
  averageFaceShapeRatios,
  classifyProntoFaceShape,
  detectHeadPoseOnImageElement,
  detectHeadPoseOnVideo,
  HeadPose,
  HeadPoseSmoother,
  warmupFaceTracker,
} from '../../utils/faceHeadTracker';
import {
  HairSegmentationMask,
  segmentHairOnImage,
  segmentHairOnVideo,
  warmupHairSegmenter,
} from '../../utils/hairSegmenter';
import {
  blendCameraProfiles,
  CameraProfile,
  DEFAULT_CAMERA_PROFILE,
  renderRealisticMirrorFrame,
  sampleCameraProfile,
} from '../../utils/realisticHairCompositor';
import { AppHeader } from '../AppHeader';
import {
  compositeHairstyleOnCanvas,
  DEFAULT_OVERLAY_TRANSFORM,
  getProcessedHairAsset,
  HAIR_COLORS,
  OverlayTransform,
  preloadHaircutAssets,
  ProcessedHairAsset,
} from '../HairstyleOverlay';
import { SafeImage } from '../SafeImage';
import { HairStyleSelector, SmartMirror3D, SmartMirror3DHandle } from '../smart-mirror';
import {
  FaceTrackingInput,
  getHairStyle3DById,
  getInitialMirrorEngineMode,
  HairDebugTelemetry,
  HairStyle3DId,
  isSmartMirror3DDebugEnabled,
  isSmartMirror3DFeatureEnabled,
  mapLegacyStyleToHair3D,
  MirrorEngineMode,
} from '../../utils/smart-mirror';

type CameraStatus = 'idle' | 'starting' | 'active' | 'error';

const FACE_SHAPE_LABELS: Record<FaceShape, { en: string; ar: string }> = {
  oval: { en: 'Oval', ar: 'بيضاوي' },
  square: { en: 'Square', ar: 'مربع' },
  round: { en: 'Round', ar: 'دائري' },
  long: { en: 'Long', ar: 'طويل' },
};

const REQUIRED_FACE_SHAPE_SAMPLES = 14;

export const SmartMirrorScreen: React.FC = () => {
  const { lang, navigate, state, selectStyle, setDetectedFaceShape, toggleSaveStyle, startBooking } =
    usePronto();
  const isAr = lang === 'ar';

  const [sourceMode, setSourceMode] = useState<'camera' | 'upload'>('camera');
  const [compareState, setCompareState] = useState<'after' | 'before'>('after');
  const [uploadedPhoto, setUploadedPhoto] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const canUse3DEngine = isSmartMirror3DFeatureEnabled();
  const is3DDebugEnabled = isSmartMirror3DDebugEnabled();
  const [engineMode, setEngineMode] = useState<MirrorEngineMode>(() => getInitialMirrorEngineMode());
  const [selected3DHairStyleId, setSelected3DHairStyleId] = useState<HairStyle3DId>(() =>
    mapLegacyStyleToHair3D(state.selectedStyleId)
  );
  const [hair3DTelemetry, setHair3DTelemetry] = useState<HairDebugTelemetry | null>(null);
  const [hairColorId, setHairColorId] = useState<string>(HAIR_COLORS[0].id);
  const [autoTrackEnabled, setAutoTrackEnabled] = useState<boolean>(true);
  const [faceLocked, setFaceLocked] = useState<boolean>(false);
  const [faceShapeSampleProgress, setFaceShapeSampleProgress] = useState<number>(0);
  const [overlayTransform, setOverlayTransform] = useState<OverlayTransform>(
    DEFAULT_OVERLAY_TRANSFORM
  );
  const [activeAsset, setActiveAsset] = useState<ProcessedHairAsset | null>(null);

  const viewportRef = useRef<HTMLElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mirrorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mirror3DRef = useRef<SmartMirror3DHandle | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Zero-lag mutable refs read inside the 60fps synced mirror canvas & 3D WebGL loops
  const poseSmootherRef = useRef<HeadPoseSmoother>(new HeadPoseSmoother());
  const trackedPoseRef = useRef<HeadPose | null>(null);
  const faceShapeSamplesRef = useRef<FaceShapeRatios[]>([]);
  const faceShapeLockedRef = useRef<boolean>(Boolean(state.detectedFaceShape));
  const trackingInputRef = useRef<FaceTrackingInput>({
    pose: null,
    facialTransformationMatrix: null,
    isMirrored: true,
    verticalAnchor: 'center',
    timestampMs: 0,
  });
  const overlayVisibilityRef = useRef<number>(0);
  const hairMaskRef = useRef<HairSegmentationMask | null>(null);
  const cameraProfileRef = useRef<CameraProfile>(DEFAULT_CAMERA_PROFILE);
  const uploadedImgRef = useRef<HTMLImageElement | null>(null);
  const activeAssetRef = useRef<ProcessedHairAsset | null>(null);
  const transformRef = useRef<OverlayTransform>(DEFAULT_OVERLAY_TRANSFORM);
  const compareRef = useRef<'after' | 'before'>('after');
  const autoTrackRef = useRef<boolean>(true);
  const engineModeRef = useRef<MirrorEngineMode>(engineMode);
  const styleIdRef = useRef<StyleId>(state.selectedStyleId);
  const dragStateRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);

  const activeStyle =
    HAIRSTYLES.find((h) => h.id === state.selectedStyleId) ?? HAIRSTYLES[0];
  const active3DHairStyle = getHairStyle3DById(selected3DHairStyleId);
  const activeColor = HAIR_COLORS.find((c) => c.id === hairColorId) ?? HAIR_COLORS[0];
  const isSaved = state.savedStyles.includes(activeStyle.id);

  // Keep synchronous refs updated for both 2D and 3D live render loops
  transformRef.current = overlayTransform;
  compareRef.current = compareState;
  autoTrackRef.current = autoTrackEnabled;
  engineModeRef.current = engineMode;
  styleIdRef.current = activeStyle.id;

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraStream(null);
    setCameraStatus('idle');
  }, []);

  const startCamera = useCallback(
    async (requestedFacing: 'user' | 'environment' = facingMode) => {
      setCameraError(null);
      setCameraStatus('starting');

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatus('error');
        setCameraError(
          isAr
            ? 'المتصفح لا يدعم تشغيل الكاميرا المباشرة هنا. يمكنك رفع صورة من جهازك بدلاً من ذلك.'
            : 'Live camera is not supported in this browser context. You can upload a photo instead.'
        );
        return;
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: requestedFacing },
              width: { ideal: 1280 },
              height: { ideal: 960 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        poseSmootherRef.current.reset();
        trackedPoseRef.current = null;
        trackingInputRef.current = {
          pose: null,
          facialTransformationMatrix: null,
          isMirrored: requestedFacing === 'user',
          verticalAnchor: 'center',
          timestampMs: performance.now(),
        };
        overlayVisibilityRef.current = 0;
        hairMaskRef.current = null;
        setFaceLocked(false);
        setUploadedPhoto(null);
        setCameraStream(stream);
        setCameraStatus('active');
        setCompareState('after');
      } catch (err) {
        const errorName = err instanceof DOMException ? err.name : '';
        setCameraStatus('error');
        setCameraStream(null);

        if (errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError') {
          setCameraError(
            isAr
              ? 'تم رفض إذن الكاميرا. يرجى السماح بالوصول للكاميرا من إعدادات المتصفح ثم المحاولة مرة أخرى.'
              : 'Camera permission was denied. Please allow camera access in your browser settings and try again.'
          );
        } else if (errorName === 'NotFoundError' || errorName === 'DevicesNotFoundError') {
          setCameraError(
            isAr
              ? 'لم يتم العثور على كاميرا متصلة بهذا الجهاز. يمكنك رفع صورة للمعاينة.'
              : 'No camera was found on this device. You can upload a photo to preview styles.'
          );
        } else if (errorName === 'NotReadableError' || errorName === 'TrackStartError') {
          setCameraError(
            isAr
              ? 'الكاميرا مستخدمة حالياً بواسطة تطبيق آخر. أغلقه ثم أعد المحاولة.'
              : 'Your camera is currently in use by another application. Close it and retry.'
          );
        } else {
          setCameraError(
            isAr
              ? 'تعذر تشغيل الكاميرا المباشرة. تأكد من تفعيل الإذن أو استخدم خيار رفع صورة.'
              : 'Could not start the live camera. Check camera permissions or use Upload Photo.'
          );
        }
      }
    },
    [facingMode, isAr]
  );

  // Attach MediaStream reliably to persistent <video>
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl || !cameraStream) return;

    videoEl.srcObject = cameraStream;
    const playPromise = videoEl.play();
    if (playPromise !== undefined) {
      playPromise.catch(() => {
        // Muted inline playback fallback
      });
    }
  }, [cameraStream, cameraStatus, sourceMode]);

  // Boot camera, MediaPipe FaceLandmarker, Hair Segmenter, and Haircut assets
  useEffect(() => {
    void startCamera('user');
    void warmupFaceTracker();
    void warmupHairSegmenter();
    preloadHaircutAssets(HAIR_COLORS[0]);
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load processed photorealistic asset whenever selected style or hair shade changes
  useEffect(() => {
    let active = true;
    preloadHaircutAssets(activeColor);
    void getProcessedHairAsset(activeStyle.id, activeColor).then((asset) => {
      if (active) {
        activeAssetRef.current = asset;
        setActiveAsset(asset);
      }
    });
    return () => {
      active = false;
    };
  }, [activeStyle.id, activeColor]);

  // Draw static/uploaded portrait composite onto mirrorCanvasRef
  const paintUploadedComposite = useCallback(() => {
    const canvas = mirrorCanvasRef.current;
    const viewportEl = viewportRef.current;
    const img = uploadedImgRef.current;
    const asset = activeAssetRef.current;
    if (!canvas || !viewportEl || !img || !img.complete || img.naturalWidth === 0 || !asset) {
      return;
    }

    const rect = viewportEl.getBoundingClientRect();
    const cssW = Math.round(rect.width);
    const cssH = Math.round(rect.height);
    if (cssW <= 0 || cssH <= 0) return;

    const isMobile =
      typeof navigator !== 'undefined' &&
      (navigator.maxTouchPoints > 0 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent));
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const uploadedPose = autoTrackRef.current ? trackedPoseRef.current : null;
    const uploadedVisibility = autoTrackRef.current
      ? uploadedPose && uploadedPose.confidence >= 0.45
        ? uploadedPose.confidence
        : 0
      : 1;

    renderRealisticMirrorFrame(ctx, {
      source: img,
      drawBase: true,
      destWidth: cssW,
      destHeight: cssH,
      isMirrored: false,
      verticalAnchor: 'top',
      hairCanvas: asset.canvas,
      metrics: asset.metrics,
      styleId: styleIdRef.current,
      pose: uploadedPose,
      hairMask: autoTrackRef.current ? hairMaskRef.current : null,
      cameraProfile: cameraProfileRef.current,
      offsetXPercent: transformRef.current.x,
      offsetYPercent: transformRef.current.y,
      userScale: transformRef.current.scale,
      opacity: transformRef.current.opacity,
      overlayVisibility: uploadedVisibility,
      allowManualStatic: !autoTrackRef.current,
      isLiveWebcam: false,
      showAfter: compareRef.current === 'after',
      fallbackWidthPercent: asset.fallbackWidthPercent,
      fallbackCenterYPercent: asset.fallbackCenterYPercent,
    });
  }, []);

  // Re-paint uploaded photo composite whenever style, color, transform, engine, or Before/After changes
  useEffect(() => {
    if (!uploadedPhoto || engineMode !== '2d-legacy') return;
    paintUploadedComposite();
  }, [
    uploadedPhoto,
    engineMode,
    activeAsset,
    activeStyle.id,
    overlayTransform,
    compareState,
    autoTrackEnabled,
    paintUploadedComposite,
  ]);

  // Run head detection, old-hair segmentation, and lighting analysis on uploaded/captured photo
  useEffect(() => {
    if (!uploadedPhoto) {
      uploadedImgRef.current = null;
      return;
    }

    let cancelled = false;
    const runStaticAnalysis = () => {
      const viewportEl = viewportRef.current;
      if (!viewportEl) return;
      const rect = viewportEl.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const img = new Image();
      img.onload = async () => {
        if (cancelled) return;
        uploadedImgRef.current = img;
        paintUploadedComposite();

        const [pose, mask] = await Promise.all([
          detectHeadPoseOnImageElement(img, rect.width, rect.height, 'top'),
          segmentHairOnImage(img),
        ]);
        if (cancelled) return;

        trackedPoseRef.current = pose;
        trackingInputRef.current = {
          pose,
          facialTransformationMatrix: pose?.facialTransformationMatrix ?? null,
          isMirrored: false,
          verticalAnchor: 'top',
          timestampMs: performance.now(),
        };
        hairMaskRef.current = mask;
        const confident = Boolean(pose && pose.confidence >= 0.45);
        overlayVisibilityRef.current = confident && pose ? pose.confidence : 0;
        setFaceLocked(confident);

        if (pose) {
          cameraProfileRef.current = sampleCameraProfile(img, pose, false, 'top');
          if (pose.faceShapeMeasurement) {
            faceShapeLockedRef.current = true;
            setFaceShapeSampleProgress(100);
            setDetectedFaceShape(pose.faceShapeMeasurement.shape, pose.faceShapeMeasurement.ratios);
          }
        }
        paintUploadedComposite();
      };
      img.src = uploadedPhoto;
    };

    runStaticAnalysis();
    window.addEventListener('resize', runStaticAnalysis);
    return () => {
      cancelled = true;
      window.removeEventListener('resize', runStaticAnalysis);
    };
  }, [uploadedPhoto, paintUploadedComposite, setDetectedFaceShape]);

  // Synced single-canvas live camera loop (zero lag between video frame, old-hair removal & new haircut)
  useEffect(() => {
    const liveActive = sourceMode === 'camera' && cameraStatus === 'active' && !uploadedPhoto;
    if (!liveActive) return;

    const isMobile =
      typeof navigator !== 'undefined' &&
      (navigator.maxTouchPoints > 0 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent));
    const maxDpr = isMobile ? 1.5 : 2;

    let cancelled = false;
    let rafId = 0;
    let processingFrame = false;
    let lastVideoTime = -1;
    let missedFrames = 0;
    let frameIndex = 0;
    let segCadence = isMobile ? 4 : 2;

    const tick = () => {
      if (cancelled) return;
      rafId = window.requestAnimationFrame(tick);

      const videoEl = videoRef.current;
      const viewportEl = viewportRef.current;
      const is3DMode = engineModeRef.current === '3d-foundation';
      const canvas = is3DMode ? null : mirrorCanvasRef.current;
      const asset = activeAssetRef.current;

      if (
        processingFrame ||
        !videoEl ||
        !viewportEl ||
        videoEl.readyState < 2 ||
        videoEl.videoWidth === 0 ||
        (!is3DMode && (!canvas || !asset))
      ) {
        return;
      }

      const rect = viewportEl.getBoundingClientRect();
      const cssW = Math.round(rect.width);
      const cssH = Math.round(rect.height);
      if (cssW <= 0 || cssH <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      let ctx: CanvasRenderingContext2D | null = null;
      if (!is3DMode && canvas) {
        const targetW = Math.round(cssW * dpr);
        const targetH = Math.round(cssH * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        ctx = canvas.getContext('2d');
        if (!ctx) return;
      }

      const isMirrored = facingMode === 'user';
      const isNewVideoFrame = videoEl.currentTime !== lastVideoTime;

      // Paint immediately in 2D mode if no new video frame arrived yet (e.g. slider/style interaction)
      if (!isNewVideoFrame || !autoTrackRef.current || compareRef.current === 'before') {
        if (is3DMode) {
          if (!autoTrackRef.current || compareRef.current === 'before') {
            trackingInputRef.current = {
              pose: null,
              facialTransformationMatrix: null,
              isMirrored,
              verticalAnchor: 'center',
              timestampMs: performance.now(),
            };
          }
          return;
        }

        if (ctx && asset) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          renderRealisticMirrorFrame(ctx, {
            source: videoEl,
            drawBase: true,
            destWidth: cssW,
            destHeight: cssH,
            isMirrored,
            verticalAnchor: 'center',
            hairCanvas: asset.canvas,
            metrics: asset.metrics,
            styleId: styleIdRef.current,
            pose: autoTrackRef.current ? trackedPoseRef.current : null,
            hairMask: autoTrackRef.current ? hairMaskRef.current : null,
            cameraProfile: cameraProfileRef.current,
            offsetXPercent: transformRef.current.x,
            offsetYPercent: transformRef.current.y,
            userScale: transformRef.current.scale,
            opacity: transformRef.current.opacity,
            overlayVisibility: autoTrackRef.current ? overlayVisibilityRef.current : 1,
            allowManualStatic: !autoTrackRef.current,
            isLiveWebcam: true,
            showAfter: compareRef.current === 'after',
            nowMs: performance.now(),
            fallbackWidthPercent: asset.fallbackWidthPercent,
            fallbackCenterYPercent: asset.fallbackCenterYPercent,
          });
        }
        return;
      }

      const frameVideoTime = videoEl.currentTime;
      lastVideoTime = frameVideoTime;
      processingFrame = true;
      frameIndex += 1;
      const timestampMs = performance.now();

      // Adaptive hair segmentation runs in 2D mode; skipped in 3D mode to keep iOS/iPad fast
      const shouldSegment = !is3DMode && (frameIndex % segCadence === 1 || !hairMaskRef.current);

      const trackingPromise: Promise<[HeadPose | null, HairSegmentationMask | null]> = shouldSegment
        ? Promise.all([
            detectHeadPoseOnVideo(videoEl, cssW, cssH, isMirrored, timestampMs),
            segmentHairOnVideo(videoEl, timestampMs),
          ])
        : detectHeadPoseOnVideo(videoEl, cssW, cssH, isMirrored, timestampMs).then((pose) => [
            pose,
            hairMaskRef.current,
          ]);

      void trackingPromise
        .then(([rawPose, mask]) => {
          if (cancelled) return;

          if (shouldSegment) {
            const elapsedMs = performance.now() - timestampMs;
            if (elapsedMs > 34) {
              segCadence = Math.min(8, segCadence + 1);
            } else if (elapsedMs < 14 && segCadence > (isMobile ? 3 : 2)) {
              segCadence -= 1;
            }
          }

          if (mask) {
            hairMaskRef.current = mask;
          }

          const liveIs3D = engineModeRef.current === '3d-foundation';

          if (rawPose && rawPose.confidence >= 0.45) {
            missedFrames = 0;
            if (liveIs3D) {
              // In 3D mode, headPoseBridge performs velocity-adaptive smoothing on position,
              // quaternion, and scale together. Passing rawPose avoids double-smoothing lag
              // and eliminates rotation/position shear against the raw 4x4 transformation matrix.
              trackedPoseRef.current = rawPose;
              trackingInputRef.current = {
                pose: rawPose,
                facialTransformationMatrix: rawPose.facialTransformationMatrix ?? null,
                isMirrored,
                verticalAnchor: 'center',
                timestampMs,
              };
            } else {
              const smoothed = poseSmootherRef.current.update(rawPose, timestampMs);
              trackedPoseRef.current = smoothed;
              trackingInputRef.current = {
                pose: smoothed,
                facialTransformationMatrix: rawPose.facialTransformationMatrix ?? null,
                isMirrored,
                verticalAnchor: 'center',
                timestampMs,
              };
            }

            // Accumulate front-aligned frames for flicker-free anatomical face-shape estimation
            const measurement = rawPose.faceShapeMeasurement;
            if (measurement?.frontAligned && !faceShapeLockedRef.current) {
              faceShapeSamplesRef.current.push(measurement.ratios);
              const count = faceShapeSamplesRef.current.length;
              const pct = Math.min(100, Math.round((count / REQUIRED_FACE_SHAPE_SAMPLES) * 100));
              setFaceShapeSampleProgress(pct);
              if (count >= REQUIRED_FACE_SHAPE_SAMPLES) {
                const averaged = averageFaceShapeRatios(faceShapeSamplesRef.current);
                const estimatedShape = classifyProntoFaceShape(averaged);
                faceShapeLockedRef.current = true;
                setDetectedFaceShape(estimatedShape, averaged);
              }
            }
            const targetVis = rawPose.confidence;
            overlayVisibilityRef.current = Math.min(
              targetVis,
              overlayVisibilityRef.current + (targetVis - overlayVisibilityRef.current) * 0.38 + 0.04
            );
            setFaceLocked((prev) => (prev ? prev : true));

            if (!liveIs3D && frameIndex % 6 === 1 && trackedPoseRef.current) {
              const sample = sampleCameraProfile(videoEl, trackedPoseRef.current, isMirrored, 'center');
              cameraProfileRef.current = blendCameraProfiles(cameraProfileRef.current, sample, 0.28);
            }
          } else {
            missedFrames += 1;
            overlayVisibilityRef.current = Math.max(0, overlayVisibilityRef.current - 0.3);
            if (liveIs3D) {
              // Forward low-confidence poses immediately (head turned beyond safe MediaPipe yaw/pitch)
              // and cap null-detection hold to 1 frame so headPoseBridge fades out cleanly instead of
              // freezing the 3D hair in mid-air for 5+ frames.
              if (rawPose || missedFrames > 1) {
                trackedPoseRef.current = null;
                trackingInputRef.current = {
                  pose: rawPose,
                  facialTransformationMatrix: rawPose?.facialTransformationMatrix ?? null,
                  isMirrored,
                  verticalAnchor: 'center',
                  timestampMs,
                };
                if (missedFrames > 5) {
                  poseSmootherRef.current.reset();
                  overlayVisibilityRef.current = 0;
                  setFaceLocked((prev) => (prev ? false : prev));
                }
              }
            } else if (missedFrames > 5) {
              poseSmootherRef.current.reset();
              trackedPoseRef.current = null;
              trackingInputRef.current = {
                pose: null,
                facialTransformationMatrix: null,
                isMirrored,
                verticalAnchor: 'center',
                timestampMs,
              };
              overlayVisibilityRef.current = 0;
              setFaceLocked((prev) => (prev ? false : prev));
            }
          }

          if (liveIs3D) {
            mirror3DRef.current?.syncRenderedVideoFrame(frameVideoTime);
          }

          // Paint the EXACT synced frame in 2D mode (3D mode renders continuously via WebGL SmartMirror3D)
          if (!is3DMode && ctx && asset) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            renderRealisticMirrorFrame(ctx, {
              source: videoEl,
              drawBase: true,
              destWidth: cssW,
              destHeight: cssH,
              isMirrored,
              verticalAnchor: 'center',
              hairCanvas: asset.canvas,
              metrics: asset.metrics,
              styleId: styleIdRef.current,
              pose: autoTrackRef.current ? trackedPoseRef.current : null,
              hairMask: autoTrackRef.current ? hairMaskRef.current : null,
              cameraProfile: cameraProfileRef.current,
              offsetXPercent: transformRef.current.x,
              offsetYPercent: transformRef.current.y,
              userScale: transformRef.current.scale,
              opacity: transformRef.current.opacity,
              overlayVisibility: autoTrackRef.current ? overlayVisibilityRef.current : 1,
              allowManualStatic: !autoTrackRef.current,
              isLiveWebcam: true,
              showAfter: compareRef.current === 'after',
              nowMs: timestampMs,
              fallbackWidthPercent: asset.fallbackWidthPercent,
              fallbackCenterYPercent: asset.fallbackCenterYPercent,
            });
          }
        })
        .finally(() => {
          processingFrame = false;
        });
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [sourceMode, cameraStatus, uploadedPhoto, facingMode]);

  const handleModeChange = (mode: 'camera' | 'upload') => {
    setSourceMode(mode);
    setCameraError(null);

    if (mode === 'upload') {
      stopCamera();
      return;
    }

    setUploadedPhoto(null);
    void startCamera(facingMode);
  };

  const handleFlipCamera = () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextFacing);
    void startCamera(nextFacing);
  };

  const handleCaptureSnapshot = () => {
    const videoEl = videoRef.current;
    if (!videoEl || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

    const rawDataUrl = canvas.toDataURL('image/jpeg', 0.92);
    stopCamera();
    setUploadedPhoto(rawDataUrl);
    setCompareState('after');
  };

  const handleDownloadComposite = async () => {
    if (engineMode === '3d-foundation') {
      const snapshot3D = mirror3DRef.current?.captureFrameDataUrl();
      if (snapshot3D) {
        const link = document.createElement('a');
        link.href = snapshot3D;
        link.download = `pronto-${activeStyle.id}-3d.jpg`;
        link.click();
      }
      return;
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const liveVisible = sourceMode === 'camera' && cameraStatus === 'active' && !uploadedPhoto;
    let sourceEl: HTMLVideoElement | HTMLImageElement | null = null;

    if (liveVisible && videoRef.current && videoRef.current.videoWidth > 0) {
      const videoEl = videoRef.current;
      sourceEl = videoEl;
      canvas.width = videoEl.videoWidth;
      canvas.height = videoEl.videoHeight;
      if (facingMode === 'user') {
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else if (uploadedPhoto) {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = uploadedPhoto;
      });
      sourceEl = img;
      canvas.width = img.naturalWidth || 900;
      canvas.height = img.naturalHeight || 1100;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    } else {
      return;
    }

    const finalUrl =
      compareState === 'after'
        ? await compositeHairstyleOnCanvas(
            canvas,
            sourceEl,
            activeStyle.id,
            activeColor,
            overlayTransform,
            autoTrackEnabled ? trackedPoseRef.current : null,
            autoTrackEnabled ? hairMaskRef.current : null,
            liveVisible && facingMode === 'user',
            liveVisible ? 'center' : 'top',
            cameraProfileRef.current,
            liveVisible,
            !autoTrackEnabled
          )
        : canvas.toDataURL('image/jpeg', 0.92);

    const link = document.createElement('a');
    link.href = finalUrl;
    link.download = `pronto-${activeStyle.id}.jpg`;
    link.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopCamera();
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        trackedPoseRef.current = null;
        overlayVisibilityRef.current = 0;
        hairMaskRef.current = null;
        setFaceLocked(false);
        setUploadedPhoto(reader.result);
        setCompareState('after');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSelectStyle = (id: StyleId) => {
    selectStyle(id);
    setSelected3DHairStyleId(mapLegacyStyleToHair3D(id));
    setCompareState('after');
    setSaveFeedback(null);
  };

  const handleSelect3DHairStyle = (hair3dId: HairStyle3DId) => {
    const def = getHairStyle3DById(hair3dId);
    setSelected3DHairStyleId(hair3dId);
    selectStyle(def.linkedLegacyStyleId);
    setCompareState('after');
    setSaveFeedback(null);
  };

  const handleSave = () => {
    const nowSaved = toggleSaveStyle(activeStyle.id);
    setSaveFeedback(
      nowSaved
        ? isAr
          ? 'تم حفظ القصة في المفضلة.'
          : 'Style saved to your favorites.'
        : isAr
          ? 'تمت إزالة القصة من المفضلة.'
          : 'Style removed from your favorites.'
    );
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (compareState !== 'after') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
    };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;

    const dxPercent = ((e.clientX - drag.lastX) / rect.width) * 100;
    const dyPercent = ((e.clientY - drag.lastY) / rect.height) * 100;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;

    setOverlayTransform((prev) => ({
      ...prev,
      x: Math.max(-35, Math.min(35, prev.x + dxPercent)),
      y: Math.max(-20, Math.min(40, prev.y + dyPercent)),
    }));
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragStateRef.current?.pointerId === e.pointerId) {
      dragStateRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const previewImageSrc =
    compareState === 'before'
      ? activeStyle.beforeImage
      : activeStyle.id === 'crop'
        ? MIRROR_AFTER_PREVIEW.src
        : activeStyle.image;

  const previewFallbackSrc =
    compareState === 'before'
      ? activeStyle.beforeFallbackImage
      : activeStyle.id === 'crop'
        ? MIRROR_AFTER_PREVIEW.fallback
        : activeStyle.fallbackImage;

  const isLiveVideoVisible = sourceMode === 'camera' && cameraStatus === 'active' && !uploadedPhoto;
  const isUserPortraitActive = isLiveVideoVisible || Boolean(uploadedPhoto);

  return (
    <div className="min-h-screen w-full flex flex-col bg-light-surface">
      <AppHeader title={isAr ? 'المرآة الذكية' : 'Smart Mirror'} showBack />

      <main className="flex-1 w-full max-w-5xl mx-auto px-5 md:px-8 pt-5 pb-28 lg:pb-12 grid grid-cols-1 lg:grid-cols-12 gap-6 animate-pronto-in">
        {/* Left/Main Viewport Column */}
        <div className="lg:col-span-7 flex flex-col gap-4">
          {/* Camera / Upload Mode Switch */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-light-surface-container border border-light-outline-variant">
            <button
              type="button"
              onClick={() => handleModeChange('camera')}
              className={`min-h-[44px] rounded-md font-label text-label-lg font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                sourceMode === 'camera'
                  ? 'bg-light-primary text-light-on-primary'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              <Camera className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{isAr ? 'كاميرا مباشرة' : 'Live Camera'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                handleModeChange('upload');
                fileInputRef.current?.click();
              }}
              className={`min-h-[44px] rounded-md font-label text-label-lg font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                sourceMode === 'upload'
                  ? 'bg-light-primary text-light-on-primary'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              <Upload className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{isAr ? 'رفع صورة' : 'Upload Photo'}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="sr-only"
              aria-label={isAr ? 'اختر صورة للمعاينة' : 'Choose a photo to preview'}
            />
          </div>

          {/* Mirror Viewport */}
          <section
            ref={viewportRef}
            className="relative h-[400px] md:h-[470px] rounded-xl overflow-hidden border border-light-outline-variant bg-light-surface-container-lowest select-none"
          >
            {/* Persistent video element keeps MediaStream active with zero unmount glitches */}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover bg-light-primary ${
                facingMode === 'user' ? 'scale-x-[-1]' : ''
              } ${isLiveVideoVisible ? 'block' : 'hidden'}`}
            />

            {/* Fallback studio preview when neither camera nor uploaded photo is active */}
            {!isUserPortraitActive && (
              <SafeImage
                src={previewImageSrc}
                fallbackSrc={previewFallbackSrc}
                alt={activeStyle.name[lang]}
                className="w-full h-full object-cover object-top"
              />
            )}

            {/* Synced 2D Legacy Canvas OR Independent Three.js 3D Mirror Foundation */}
            {isUserPortraitActive && engineMode === '2d-legacy' && (
              <canvas
                ref={mirrorCanvasRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerCancel={handleCanvasPointerUp}
                className={`absolute inset-0 w-full h-full touch-none select-none z-10 ${
                  compareState === 'after' ? 'cursor-grab active:cursor-grabbing' : ''
                }`}
              />
            )}

            {isUserPortraitActive && engineMode === '3d-foundation' && (
              <SmartMirror3D
                ref={mirror3DRef}
                videoRef={videoRef}
                uploadedImgRef={uploadedImgRef}
                trackingInputRef={trackingInputRef}
                isMirrored={isLiveVideoVisible && facingMode === 'user'}
                verticalAnchor={isLiveVideoVisible ? 'center' : 'top'}
                selectedStyleId={activeStyle.id}
                selectedHairStyleId={selected3DHairStyleId}
                hairColorId={activeColor.id}
                hairScaleMultiplier={overlayTransform.scale}
                hairBlendOpacity={overlayTransform.opacity}
                compareState={compareState}
                autoTrackEnabled={autoTrackEnabled}
                debug={is3DDebugEnabled}
                onHairTelemetryChange={setHair3DTelemetry}
                onWebGLUnavailable={() => setEngineMode('2d-legacy')}
              />
            )}

            {/* Subtle Face Alignment Guide only while waiting for face detection */}
            {isLiveVideoVisible && (!autoTrackEnabled || !faceLocked) && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
              >
                <div className="w-48 h-64 md:w-56 md:h-72 rounded-full border border-dashed border-light-on-primary/35" />
              </div>
            )}

            {/* Top Overlay: Selected Style & Before/After Toggle */}
            <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
              <span className="pointer-events-auto px-3 py-1.5 rounded-full bg-light-surface-container-low/95 border border-light-primary text-light-primary font-label text-label-sm font-medium truncate">
                {engineMode === '3d-foundation'
                  ? active3DHairStyle.name[lang]
                  : activeStyle.name[lang]}
              </span>

              <div className="pointer-events-auto inline-flex rounded-full bg-light-surface-container-low/95 border border-light-outline-variant p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setCompareState('after')}
                  className={`px-3 py-1 rounded-full font-label text-label-sm font-medium transition-colors cursor-pointer ${
                    compareState === 'after'
                      ? 'bg-light-primary text-light-on-primary'
                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  {isAr ? 'بعد' : 'After'}
                </button>
                <button
                  type="button"
                  onClick={() => setCompareState('before')}
                  className={`px-3 py-1 rounded-full font-label text-label-sm font-medium transition-colors cursor-pointer ${
                    compareState === 'before'
                      ? 'bg-light-primary text-light-on-primary'
                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  {isAr ? 'قبل' : 'Before'}
                </button>
              </div>
            </div>

            {/* Bottom Controls inside Mirror Viewport */}
            <div className="absolute bottom-3 inset-x-3 z-20 flex items-center justify-center gap-2">
              {isLiveVideoVisible && (
                <>
                  <button
                    type="button"
                    onClick={handleFlipCamera}
                    aria-label={isAr ? 'تبديل الكاميرا' : 'Switch camera'}
                    className="min-h-[42px] px-3.5 py-2 rounded-full bg-light-surface-container-low/95 border border-light-outline-variant text-light-primary font-label text-label-sm font-medium inline-flex items-center gap-1.5 hover:border-light-primary transition-colors cursor-pointer"
                  >
                    <SwitchCamera className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    <span className="hidden sm:inline">{isAr ? 'تبديل' : 'Flip'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCaptureSnapshot}
                    className="min-h-[42px] px-5 py-2 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm font-semibold inline-flex items-center gap-2 hover:bg-light-primary-container transition-colors cursor-pointer"
                  >
                    <Camera className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    <span>{isAr ? 'التقاط صورة' : 'Capture'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={stopCamera}
                    aria-label={isAr ? 'إيقاف الكاميرا' : 'Stop camera'}
                    className="min-h-[42px] px-3.5 py-2 rounded-full bg-light-surface-container-low/95 border border-light-outline-variant text-light-on-surface-variant font-label text-label-sm font-medium inline-flex items-center gap-1.5 hover:border-light-primary transition-colors cursor-pointer"
                  >
                    <CameraOff className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    <span className="hidden sm:inline">{isAr ? 'إيقاف' : 'Stop'}</span>
                  </button>
                </>
              )}

              {sourceMode === 'camera' && cameraStatus === 'starting' && (
                <span className="px-4 py-2 rounded-full bg-light-surface-container-low/95 border border-light-outline-variant text-light-primary font-label text-label-sm font-medium">
                  {isAr ? 'جاري تشغيل الكاميرا...' : 'Starting camera...'}
                </span>
              )}

              {sourceMode === 'camera' &&
                cameraStatus !== 'active' &&
                cameraStatus !== 'starting' &&
                !uploadedPhoto && (
                  <button
                    type="button"
                    onClick={() => void startCamera(facingMode)}
                    className="min-h-[42px] px-5 py-2 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm font-semibold inline-flex items-center gap-2 hover:bg-light-primary-container transition-colors cursor-pointer"
                  >
                    <Camera className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    <span>{isAr ? 'تشغيل الكاميرا' : 'Enable Live Camera'}</span>
                  </button>
                )}

              {uploadedPhoto && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDownloadComposite()}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-full bg-light-surface-container-low/95 border border-light-outline-variant text-light-primary font-label text-label-sm font-medium inline-flex items-center gap-1.5 hover:border-light-primary transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{isAr ? 'حفظ الصورة' : 'Download'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-full bg-light-surface-container-low/95 border border-light-outline-variant text-light-primary font-label text-label-sm font-medium hover:border-light-primary transition-colors cursor-pointer"
                  >
                    {isAr ? 'تغيير الصورة' : 'Change photo'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUploadedPhoto(null);
                      setSourceMode('camera');
                      void startCamera(facingMode);
                    }}
                    className="min-h-[40px] px-4 py-1.5 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm font-medium inline-flex items-center gap-1.5 hover:bg-light-primary-container transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{isAr ? 'الكاميرا' : 'Camera'}</span>
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Live Fit & Hair Color Adjustment Panel */}
          {isUserPortraitActive && (
            <section className="rounded-xl bg-light-surface-container border border-light-outline-variant p-4 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = !autoTrackEnabled;
                    setAutoTrackEnabled(next);
                    poseSmootherRef.current.reset();
                    if (next) {
                      overlayVisibilityRef.current = 0;
                      setOverlayTransform(DEFAULT_OVERLAY_TRANSFORM);
                    } else {
                      trackedPoseRef.current = null;
                      overlayVisibilityRef.current = 1;
                      setFaceLocked(false);
                    }
                  }}
                  className={`min-h-[38px] px-3 py-1.5 rounded-md border font-label text-label-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    autoTrackEnabled
                      ? 'bg-light-primary text-light-on-primary border-light-primary'
                      : 'bg-light-surface-container-low text-light-on-surface border-light-outline-variant hover:border-light-primary'
                  }`}
                >
                  <ScanFace className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>
                    {autoTrackEnabled
                      ? isAr
                        ? 'تثبيت تلقائي على الرأس: مفعّل'
                        : 'Auto-fit to head: On'
                      : isAr
                        ? 'ضبط يدوي بالسحب'
                        : 'Manual drag fit'}
                  </span>
                </button>

                <div className="flex items-center gap-3">
                  {canUse3DEngine && (
                    <button
                      type="button"
                      onClick={() =>
                        setEngineMode((prev) =>
                          prev === '3d-foundation' ? '2d-legacy' : '3d-foundation'
                        )
                      }
                      className={`min-h-[38px] px-3 py-1.5 rounded-md border font-label text-label-sm font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        engineMode === '3d-foundation'
                          ? 'bg-light-primary text-light-on-primary border-light-primary'
                          : 'bg-light-surface-container-low text-light-on-surface border-light-outline-variant hover:border-light-primary'
                      }`}
                    >
                      <Box className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span>
                        {engineMode === '3d-foundation'
                          ? isAr
                            ? 'المحرك 3D (تجريبي)'
                            : '3D Engine (Beta)'
                          : isAr
                            ? 'تفعيل 3D'
                            : 'Try 3D'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setOverlayTransform(DEFAULT_OVERLAY_TRANSFORM)}
                    className="inline-flex items-center gap-1 font-label text-label-sm text-light-on-surface-variant hover:text-light-primary transition-colors shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Size Slider */}
                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between font-label text-label-sm text-light-on-surface-variant">
                    <span>{isAr ? 'حجم القصة' : 'Haircut Size'}</span>
                    <span className="font-mono tabular-nums text-light-primary">
                      {Math.round(overlayTransform.scale * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.7"
                    max="1.45"
                    step="0.02"
                    value={overlayTransform.scale}
                    onChange={(e) =>
                      setOverlayTransform((prev) => ({
                        ...prev,
                        scale: parseFloat(e.target.value),
                      }))
                    }
                    className="w-full accent-[#123D2B] cursor-pointer"
                  />
                </label>

                {/* Blend / Opacity Slider */}
                <label className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between font-label text-label-sm text-light-on-surface-variant">
                    <span>{isAr ? 'درجة الدمج' : 'Blend'}</span>
                    <span className="font-mono tabular-nums text-light-primary">
                      {Math.round(overlayTransform.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.65"
                    max="1"
                    step="0.02"
                    value={overlayTransform.opacity}
                    onChange={(e) =>
                      setOverlayTransform((prev) => ({
                        ...prev,
                        opacity: parseFloat(e.target.value),
                      }))
                    }
                    className="w-full accent-[#123D2B] cursor-pointer"
                  />
                </label>
              </div>

              {/* Hair Color Swatches */}
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-light-outline-variant/60">
                <span className="font-label text-label-sm text-light-on-surface-variant">
                  {isAr ? 'لون الشعر' : 'Hair Shade'}
                </span>
                <div className="flex items-center gap-2">
                  {HAIR_COLORS.map((color) => {
                    const selected = color.id === activeColor.id;
                    return (
                      <button
                        key={color.id}
                        type="button"
                        onClick={() => setHairColorId(color.id)}
                        title={isAr ? color.labelAr : color.labelEn}
                        aria-label={isAr ? color.labelAr : color.labelEn}
                        style={{ backgroundColor: color.swatch }}
                        className={`w-7 h-7 rounded-full transition-transform cursor-pointer ${
                          selected
                            ? 'ring-2 ring-offset-2 ring-light-primary scale-105'
                            : 'border border-light-outline-variant hover:scale-105'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {cameraError && (
            <div
              role="alert"
              className="rounded-lg bg-light-error-container text-light-on-error-container p-4 flex flex-col gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                <p className="font-body text-body-md">{cameraError}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void startCamera(facingMode)}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{isAr ? 'إعادة المحاولة' : 'Retry Camera'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleModeChange('upload');
                    fileInputRef.current?.click();
                  }}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-md bg-light-surface-container border border-light-outline-variant text-light-primary font-label text-label-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{isAr ? 'رفع صورة بدلاً من ذلك' : 'Upload Photo Instead'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right/Bottom Controls Column */}
        <div className="lg:col-span-5 flex flex-col gap-6 lg:pt-1">
          {/* Style Selector: Dedicated 3D HairStyleSelector in 3D mode OR existing 2D legacy selector */}
          {engineMode === '3d-foundation' ? (
            <HairStyleSelector
              lang={lang}
              selectedStyleId={selected3DHairStyleId}
              loadStatus={hair3DTelemetry?.loadStatus ?? 'idle'}
              errorMessage={hair3DTelemetry?.errorMessage}
              onSelectStyle={handleSelect3DHairStyle}
              onRetry={() => mirror3DRef.current?.retryHairLoad()}
              onBrowseByFaceShape={() => navigate('suggestions')}
            />
          ) : (
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                  {isAr ? 'اختر قصة للمعاينة' : 'Choose a style to preview'}
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('suggestions')}
                  className="font-label text-label-sm font-medium text-light-primary hover:underline whitespace-nowrap cursor-pointer"
                >
                  {isAr ? 'حسب شكل الوجه' : 'By face shape'}
                </button>
              </div>

              <div className="flex gap-2.5 overflow-x-auto pb-2 lg:grid lg:grid-cols-2 lg:overflow-visible no-scrollbar">
                {HAIRSTYLES.map((style) => {
                  const selected = style.id === activeStyle.id;
                  return (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => handleSelectStyle(style.id)}
                      className={`shrink-0 w-28 lg:w-auto rounded-lg p-2 flex flex-col items-center gap-2 text-center border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-light-surface-container-high border-light-primary'
                          : 'bg-light-surface-container border-light-outline-variant hover:border-light-primary'
                      }`}
                    >
                      <SafeImage
                        src={style.image}
                        fallbackSrc={style.fallbackImage}
                        alt={style.name[lang]}
                        className="w-full h-20 lg:h-28 object-cover object-top rounded-md"
                      />
                      <span className="font-label text-label-sm font-medium text-light-on-surface">
                        {style.shortName[lang]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Live Face-Shape Detection & Match Readout */}
          <section className="rounded-xl bg-light-surface-container border border-light-outline-variant p-4 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-lg bg-light-secondary-container border border-light-outline-variant/60 flex items-center justify-center text-light-primary-container shrink-0">
                  <ScanFace className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="font-label text-label-sm text-light-on-surface-variant">
                    {isAr ? 'تحليل شكل الوجه المباشر' : 'Live Face Shape Detection'}
                  </p>
                  <p className="font-title text-title-md font-semibold text-light-primary truncate">
                    {state.detectedFaceShape
                      ? isAr
                        ? `وجه ${FACE_SHAPE_LABELS[state.detectedFaceShape].ar}`
                        : `${FACE_SHAPE_LABELS[state.detectedFaceShape].en} Face`
                      : isUserPortraitActive
                        ? isAr
                          ? 'انظر للأمام مباشرة للقياس...'
                          : 'Look straight ahead to measure...'
                        : isAr
                          ? 'فعّل الكاميرا أو ارفع صورة للتحليل'
                          : 'Enable camera or upload photo'}
                  </p>
                </div>
              </div>

              {state.detectedFaceShape && (
                <button
                  type="button"
                  onClick={() => {
                    faceShapeSamplesRef.current = [];
                    faceShapeLockedRef.current = false;
                    setFaceShapeSampleProgress(0);
                    setDetectedFaceShape(null, null);
                  }}
                  className="min-h-[34px] px-2.5 rounded-md border border-light-outline-variant text-light-on-surface-variant hover:text-light-primary hover:border-light-primary font-label text-label-sm font-medium inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{isAr ? 'إعادة' : 'Rescan'}</span>
                </button>
              )}
            </div>

            {!state.detectedFaceShape && isUserPortraitActive && faceShapeSampleProgress > 0 && (
              <div className="flex items-center gap-2.5">
                <div className="flex-1 h-1.5 rounded-full bg-light-surface-container-highest overflow-hidden">
                  <div
                    className="h-full bg-light-primary transition-all duration-150"
                    style={{ width: `${faceShapeSampleProgress}%` }}
                  />
                </div>
                <span className="font-mono text-label-sm text-light-primary tabular-nums">
                  {faceShapeSampleProgress}%
                </span>
              </div>
            )}

            {state.detectedFaceShape && (
              <>
                <div className="rounded-lg bg-light-surface-container-high/70 border border-light-outline-variant/60 px-3 py-2.5 flex items-center justify-between gap-2">
                  <span className="font-body text-body-sm text-light-on-surface-variant">
                    {activeStyle.faceMatch[state.detectedFaceShape].tip[lang]}
                  </span>
                  <span className="font-mono text-label-sm font-semibold text-light-primary tabular-nums shrink-0">
                    {activeStyle.faceMatch[state.detectedFaceShape].percent}%
                  </span>
                </div>

                {state.detectedFaceRatios && (
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-md bg-light-surface px-2 py-1.5 border border-light-outline-variant/60">
                      <p className="font-label text-[11px] text-light-on-surface-variant">
                        {isAr ? 'الطول/العرض' : 'Len/Width'}
                      </p>
                      <p className="font-mono text-label-sm font-semibold text-light-on-surface tabular-nums">
                        {state.detectedFaceRatios.lengthToCheek.toFixed(2)}
                      </p>
                    </div>
                    <div className="rounded-md bg-light-surface px-2 py-1.5 border border-light-outline-variant/60">
                      <p className="font-label text-[11px] text-light-on-surface-variant">
                        {isAr ? 'الجبهة/الفك' : 'Brow/Jaw'}
                      </p>
                      <p className="font-mono text-label-sm font-semibold text-light-on-surface tabular-nums">
                        {state.detectedFaceRatios.foreheadToJaw.toFixed(2)}
                      </p>
                    </div>
                    <div className="rounded-md bg-light-surface px-2 py-1.5 border border-light-outline-variant/60">
                      <p className="font-label text-[11px] text-light-on-surface-variant">
                        {isAr ? 'الفك/الوجنة' : 'Jaw/Cheek'}
                      </p>
                      <p className="font-mono text-label-sm font-semibold text-light-on-surface tabular-nums">
                        {state.detectedFaceRatios.jawToCheek.toFixed(2)}
                      </p>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => navigate('suggestions')}
                  className="w-full min-h-[40px] px-3 py-2 rounded-md bg-light-surface-container-high border border-light-outline-variant text-light-primary font-label text-label-sm font-semibold hover:border-light-primary transition-colors cursor-pointer"
                >
                  {isAr
                    ? `عرض كل القصات المناسبة للوجه ال${FACE_SHAPE_LABELS[state.detectedFaceShape].ar}`
                    : `View all styles for ${FACE_SHAPE_LABELS[state.detectedFaceShape].en} faces`}
                </button>
              </>
            )}
          </section>

          {/* Save & Book Actions */}
          <section className="flex flex-col gap-3">
            {saveFeedback && (
              <div
                role="status"
                className="rounded-md bg-success-container text-on-success-container px-4 py-3 flex items-center gap-2"
              >
                <CheckCircle2 className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="font-body text-body-md">{saveFeedback}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleSave}
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 py-3 rounded-md bg-light-surface-container text-light-primary border border-light-outline-variant font-label text-label-lg font-medium hover:border-light-primary transition-colors cursor-pointer"
              >
                <Bookmark
                  className={`w-5 h-5 shrink-0 ${isSaved ? 'fill-light-primary' : ''}`}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{isSaved ? (isAr ? 'محفوظة' : 'Saved') : isAr ? 'حفظ القصة' : 'Save style'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  startBooking({
                    serviceIds: ['haircut'],
                    isFullPackage: false,
                    styleId: activeStyle.id,
                  })
                }
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 py-3 rounded-md bg-light-surface-container-high text-light-on-surface border border-light-primary font-label text-label-lg font-medium hover:bg-light-surface-bright transition-colors cursor-pointer"
              >
                <Sparkles className="w-5 h-5 text-light-primary-container shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{isAr ? 'احجز بها' : 'Book with style'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                startBooking({
                  serviceIds: ['haircut', 'beard'],
                  isFullPackage: false,
                  styleId: activeStyle.id,
                })
              }
              className="hidden lg:inline-flex w-full items-center justify-center gap-2 min-h-[52px] px-6 py-3 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg font-semibold hover:bg-light-primary-container transition-colors cursor-pointer"
            >
              <CalendarCheck className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              <span>{isAr ? 'احجز الآن' : 'Book now'}</span>
            </button>
          </section>
        </div>
      </main>

      {/* Sticky Bottom CTA (Mobile) */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-light-surface-container-low/95 backdrop-blur-sm border-t border-light-outline-variant px-5 py-3">
        <button
          type="button"
          onClick={() =>
            startBooking({
              serviceIds: ['haircut', 'beard'],
              isFullPackage: false,
              styleId: activeStyle.id,
            })
          }
          className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg font-semibold hover:bg-light-primary-container transition-colors cursor-pointer"
        >
          <CalendarCheck className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          <span>{isAr ? 'احجز الآن' : 'Book now'}</span>
        </button>
      </div>
    </div>
  );
};
