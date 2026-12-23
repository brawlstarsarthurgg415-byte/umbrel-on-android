# Umbrel Kaggle

Umbrel Kaggle is a separate execution target for the Umbrel-on-Android project.
The Kaggle runtime is intended to host the Umbrel services and app workloads;
the phone is a browser-based remote console only.

## Design goals

- Keep the existing Android/Termux implementation unchanged.
- Run the backend and app workloads inside the Kaggle runtime.
- Serve the Umbrel web interface from the Kaggle runtime and display it on the phone.
- Detect Docker Engine, container privileges, KVM, and available resources before attempting installation.
- Do not assume KVM or Docker-in-Docker is available. Kaggle runtimes are managed and temporary.

## First-run check

In a Kaggle notebook, run:

```python
!python /kaggle/working/umbrel-on-android/kaggle/umbrel_kaggle.py
```

Or run the script from a terminal after cloning this repository.

The preflight reports whether Docker CLI/daemon and `/dev/kvm` are available. It does not modify the host, install privileged services, or claim that Docker is running.

## Planned stages

1. Runtime preflight and capability report.
2. Kaggle-specific service launcher, only for capabilities the runtime actually provides.
3. Umbrel backend integration and app catalog compatibility.
4. Browser access from the phone through a temporary, explicitly scoped web tunnel.
5. Persistence/export strategy for data that must survive Kaggle session shutdown.

## Important limitations

Kaggle sessions are temporary and may stop or reset. A Kaggle notebook is not a permanent home-server host. Publicly exposing an unauthenticated Docker or Umbrel administration API is unsafe; remote access must be restricted even if the first prototype uses a simple access mechanism.
