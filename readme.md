# AxisOps Mobile

Offline-first mobile platform for field operations, activity tracking and operational workflows.

![Banner](assets/Banner.png)

---

## Overview

AxisOps is an open-source mobile application designed for field teams operating in unstable or fully offline environments.

The platform focuses on:
- Offline-first workflows
- Local data persistence
- Background synchronization
- Activity reporting
- Operational checklists
- Route and task execution
- Resilient mobile architecture

---

## Screenshots

| Dashboard | Activities | Offline Queue |
|---|---|---|
| image | image | image |

---

## Tech Stack

- Expo
- React Native
- JavaScript
- SQLite
- Zustand
- Axios
- React Navigation
- Expo Secure Store

---

## Architecture

### Offline-first approach

AxisOps was designed around unreliable connectivity scenarios.

Core principles:
- Local-first persistence
- Deferred synchronization
- Conflict-safe sync queues
- Background retries
- Secure token persistence
- Graceful degradation

---

## Main Challenges

### Offline synchronization

One of the biggest engineering challenges was designing a reliable synchronization layer capable of:
- Working fully offline
- Handling partial sync failures
- Preserving operation integrity
- Avoiding duplicated operations
- Recovering interrupted sync states

### Authentication persistence

The application implements persistent authentication strategies compatible with offline environments while maintaining security considerations.

### Local database consistency

The mobile layer relies heavily on local persistence and state reconciliation strategies.

---

## Features

- Activity reports
- Operational checklists
- Route management
- Sync queue
- Offline mode
- Local caching
- Background synchronization
- Authentication persistence

---

## Future Roadmap

- Background sync workers
- Map integration
- Photo uploads
- Push notifications
- Multi-tenant support
- Web dashboard
- Advanced conflict resolution

---

## Running locally

```bash
npm install
npx expo start