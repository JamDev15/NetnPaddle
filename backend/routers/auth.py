import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from database import get_db
from models import AdminSession, PushSubscription

router = APIRouter()

def utc_now():
    return datetime.now(timezone.utc).isoformat()

def token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()

def get_admin_session(authorization: str = Header(None), db: Session = Depends(get_db)):
    if not authorization or not authorization.startswith("Bearer ") or len(authorization) > 256:
        raise HTTPException(status_code=401, detail="Unauthorized")
    digest = token_hash(authorization[7:])
    row = db.get(AdminSession, digest)
    if not row or row.expires_at <= utc_now():
        raise HTTPException(status_code=401, detail="Unauthorized")
    return digest

def require_admin(session=Depends(get_admin_session)):
    return True

class LoginRequest(BaseModel):
    username: str = Field(max_length=128)
    password: str = Field(max_length=512)

@router.post("/login")
def login(req: LoginRequest, db: Session = Depends(get_db)):
    password = os.getenv("ADMIN_PASSWORD")
    if not password:
        raise HTTPException(status_code=503, detail="Admin authentication is not configured")
    if not (hmac.compare_digest(req.username.encode(), os.getenv("ADMIN_USERNAME", "admin").encode()) and
            hmac.compare_digest(req.password.encode(), password.encode())):
        raise HTTPException(status_code=401, detail="Invalid username or password")
    token = secrets.token_urlsafe(48)
    db.add(AdminSession(token_hash=token_hash(token), expires_at=(datetime.now(timezone.utc)+timedelta(days=90)).isoformat()))
    db.commit()
    return {"token": token, "message": "Login successful"}

@router.post("/logout")
def logout(session=Depends(get_admin_session), db: Session=Depends(get_db)):
    db.query(PushSubscription).filter_by(session_hash=session).delete()
    db.query(AdminSession).filter_by(token_hash=session).delete()
    db.commit()
    return {"message": "Logged out"}
