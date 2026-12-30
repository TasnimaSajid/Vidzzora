from vidforge.config import LocalConfig, load_settings, write_local_config


def test_defaults(settings, home):
    assert settings.home == home.resolve()
    assert settings.encoder is None
    assert settings.minimax_api_key is None
    assert settings.budget_per_video_usd == 1.00
    assert settings.budget_per_month_usd == 25.00
    assert settings.kokoro_model == home.resolve() / "models/kokoro/kokoro-v1.0.onnx"


def test_dotenv_is_read_and_key_never_printed(home):
    (home / ".env").write_text("MINIMAX_API_KEY=sk-secret-123\nVF_BUDGET_PER_VIDEO_USD=0.5\n")
    s = load_settings(home)
    assert s.minimax_api_key.get_secret_value() == "sk-secret-123"
    assert "sk-secret-123" not in repr(s)
    assert "sk-secret-123" not in s.model_dump_json()
    assert s.budget_per_video_usd == 0.5


def test_encoder_from_local_config_and_env_override(home, monkeypatch):
    write_local_config(home / "data" / "local_config.json", LocalConfig(encoder="h264_qsv"))
    assert load_settings(home).encoder == "h264_qsv"
    monkeypatch.setenv("VF_ENCODER", "libx264")
    assert load_settings(home).encoder == "libx264"
