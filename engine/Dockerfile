# The video engine in a Linux container. For Windows PCs where Smart App Control blocks the
# engine's compiled Python parts: docker compose --profile engine up --build engine
FROM python:3.12-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libsndfile1 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY pyproject.toml README.md ./
COPY src ./src
RUN pip install --no-cache-dir -e .
COPY brands ./brands
COPY fonts ./fonts
COPY music ./music

# data/ (projects, database) and models/ (the Kokoro voice) are mounted from the host.
ENV VF_HOME=/app VF_API_HOST=0.0.0.0 VF_API_PORT=8765 VF_ENCODER=libx264 PYTHONUNBUFFERED=1
EXPOSE 8765
CMD ["python", "-m", "vidforge.cli", "serve"]
