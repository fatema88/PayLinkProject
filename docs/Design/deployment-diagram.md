# PayLink Deployment Diagram

```mermaid
flowchart TB
    subgraph HOST["Docker Compose host"]
        FRONT["Frontend container<br/>React + Vite<br/>Port 5173"]

        subgraph APP_NET["Application containers"]
            API["paylink-app<br/>NestJS API + Swagger<br/>Port 3000"]
            NW["paylink-notifications<br/>Notification worker"]
            RW["paylink-reconciliation<br/>Reconciliation worker"]
        end

        subgraph DATA_NET["Data services"]
            PG[("paylink-db<br/>PostgreSQL 17<br/>Port 5432")]
            RMQ["paylink-rabbitmq<br/>RabbitMQ 4<br/>Ports 5672"]
        end

        subgraph MOCK_NET["Mock biller containers"]
            EC["ElectroCo mock<br/>REST + HMAC v2<br/>Port 4100"]
            AC["AquaCo mock<br/>SOAP/XML<br/>Port 4200"]
            TN["TopUpNet mock<br/>REST callbacks<br/>Port 4300"]
        end

        subgraph HEALTH["Docker health checks"]
            HC1["PostgreSQL readiness"]
            HC2["RabbitMQ ping"]
            HC3["API /health"]
            HC4["Frontend HTTP"]
            HC5["Mock biller /health"]
        end
    end

    USER["Browser customer/admin/support"]
    PROVIDER["Simulated SMS / Push sender"]

    USER --> FRONT
    FRONT -->|"same-origin proxy"| API
    API --> PG
    API --> RMQ
    API --> EC
    API --> AC
    API --> TN
    NW --> PG
    NW --> RMQ
    NW --> PROVIDER
    RW --> PG
    RW --> RMQ
    RMQ --> NW
    RMQ --> RW
    TN -->|"signed callback"| API
    PG --> HC1
    RMQ --> HC2
    API --> HC3
    FRONT --> HC4
    EC --> HC5
    AC --> HC5
    TN --> HC5
```

Docker Compose starts PostgreSQL and RabbitMQ with persistent volumes,
three mock billers, the API, the frontend, and independent notification and
reconciliation workers. The API runs Prisma migrations before start. Health
checks gate the worker and frontend startup until dependencies are ready.
