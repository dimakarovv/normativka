"""Локальный сервис конвертации DOCX -> PDF для Нормативка.про.

Требования: Python 3.11+, LibreOffice (soffice) в PATH.
Запуск:  python3 server/convert.py
Порт:   8321
"""
import subprocess
import tempfile
from pathlib import Path

from fastapi import FastAPI, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
import uvicorn

app = FastAPI(title="Normativka converter")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def soffice_available() -> bool:
    try:
        subprocess.run(["soffice", "--version"], capture_output=True, timeout=10)
        return True
    except Exception:
        return False


@app.get("/health")
def health():
    return {"ok": True, "soffice": soffice_available()}


@app.post("/convert")
async def convert(file: UploadFile = File(...)):
    if not soffice_available():
        return {"error": "LibreOffice (soffice) не найден в PATH"}, 503
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        src = tmp / "normy.docx"
        src.write_bytes(await file.read())
        subprocess.run(
            ["soffice", "--headless", "--convert-to", "pdf", "--outdir", str(tmp), str(src)],
            capture_output=True, timeout=120,
        )
        out = tmp / "normy.pdf"
        if not out.exists():
            return {"error": "Конвертация не выполнена"}, 500
        data = out.read_bytes()
    from fastapi.responses import Response
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": 'attachment; filename="normy.pdf"'})


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8321)
