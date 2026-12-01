"""
ResQMind AI – Optional Python FastAPI Computer Vision & Geospatial Microservice.
Extension point for external GPU/CPU nodes with OpenCV, Ultralytics YOLO, NetworkX, and Shapely installed.
The primary Node.js/Express server executes Gemini multimodal vision, sharp/ffmpeg annotation,
georeferencing, and Dijkstra routing natively without requiring Python pip packages.
"""

from typing import List, Optional
import os
from fastapi import FastAPI, File, UploadFile, HTTPException
from pydantic import BaseModel, Field

try:
    import cv2
    import numpy as np
    from ultralytics import YOLO
    import networkx as nx
    from shapely.geometry import Point
    CV_LIBS_AVAILABLE = True
except ImportError:
    CV_LIBS_AVAILABLE = False

app = FastAPI(title="ResQMind Python CV & Geospatial Extension", version="1.0.0")

MODEL_PATH = os.getenv("YOLO_MODEL_PATH", "yolov8n.pt")
INFERENCE_SIZE = int(os.getenv("YOLO_IMGSZ", "640"))
_model = None


def get_yolo_model():
    global _model
    if not CV_LIBS_AVAILABLE:
        raise RuntimeError("OpenCV / Ultralytics YOLO packages are not installed in this Python runtime.")
    if _model is None:
        _model = YOLO(MODEL_PATH)
    return _model


class DetectionOut(BaseModel):
    object_class: str
    bbox: List[float] = Field(..., min_length=4, max_length=4)
    confidence: float
    uncertain: bool


class EdgeDetectResponse(BaseModel):
    device: str
    imgsz: int
    detections: List[DetectionOut]


@app.get("/health")
def health():
    return {
        "status": "ok",
        "cv_libs_available": CV_LIBS_AVAILABLE,
        "model_path": MODEL_PATH,
        "inference_size": INFERENCE_SIZE,
    }


@app.post("/detect", response_model=EdgeDetectResponse)
async def detect_objects(file: UploadFile = File(...), conf: float = 0.45):
    if not CV_LIBS_AVAILABLE:
        raise HTTPException(
            status_code=501,
            detail="Optional CV libraries (ultralytics, opencv-python, shapely, networkx) are not installed.",
        )
    content = await file.read()
    arr = np.frombuffer(content, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Invalid image payload.")

    model = get_yolo_model()
    results = model.predict(img, imgsz=INFERENCE_SIZE, conf=conf, device="cpu", verbose=False)
    detections: List[DetectionOut] = []
    for r in results:
        for box in r.boxes:
            x1, y1, x2, y2 = box.xyxy[0].tolist()
            score = float(box.conf[0])
            cls_name = model.names[int(box.cls[0])]
            detections.append(
                DetectionOut(
                    object_class=cls_name,
                    bbox=[x1, y1, x2 - x1, y2 - y1],
                    confidence=round(score, 3),
                    uncertain=score < 0.55,
                )
            )
    return EdgeDetectResponse(device="cpu", imgsz=INFERENCE_SIZE, detections=detections)
