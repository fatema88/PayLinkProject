# PayLink architecture (layered modular monolith)
 
```mermaid
flowchart TB
    subgraph PRES["Presentation tier"]
        CTRL["Controllers, DTO validation, OpenAPI"]
    end
 
    subgraph BIZ["Business tier (services)"]
        direction LR
        WAL["Wallet<br/>Ledger and holds"]
        CAT["Biller catalog<br/>Billers, fields"]
        PAY["Payments<br/>State, idempotency"]
        FEE["Fees<br/>Strategy per biller"]
        ADP["Biller adapters<br/>Adapter + Factory"]
        FRD["Fraud checks<br/>Chain of rules"]
        NOT["Notifications<br/>Observer, retries"]
        REC["Reconciliation<br/>Settlement files"]
    end
 
    subgraph DATA["Data access tier"]
        REPO["Repositories (TypeORM) + migrations"]
    end
 
    subgraph DB["Database tier"]
        SQL[("SQL Server")]
        MQ["Message broker"]
    end
 
    EXT["External: mock billers<br/>ElectroCo, AquaCo, TopUpNet"]
 
    CTRL --> BIZ
    BIZ --> REPO
    REPO --> SQL
    ADP --> EXT
    NOT --> MQ
    REC --> MQ
 
    classDef sync fill:#E1F5EE,stroke:#0F6E56,color:#085041
    classDef event fill:#EEEDFE,stroke:#534AB7,color:#3C3489
    class WAL,CAT,PAY,FEE,ADP,FRD sync
    class NOT,REC event
```
 

 
