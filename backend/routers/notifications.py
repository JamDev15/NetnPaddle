import base64
import hashlib
import json
import logging
import os
import uuid
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from database import get_db, SessionLocal
from models import AdminNotification, PushSubscription, AdminSession
from routers.auth import get_admin_session, utc_now
from pywebpush import webpush, WebPushException

router = APIRouter()
logger = logging.getLogger(__name__)

def config():
    key = os.getenv("VAPID_PUBLIC_KEY", "")
    private = os.getenv("VAPID_PRIVATE_KEY", "")
    return key, private

def valid_endpoint(endpoint):
    try:
        url = urlsplit(endpoint)
        host = url.hostname or ""
        allowed = host in ("fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com") or host.endswith(".push.apple.com")
        return url.scheme == "https" and allowed and url.port in (None,443) and not url.username and not url.password and bool(url.path) and not url.fragment
    except ValueError:
        return False

def valid_key(value, length):
    try:
        return len(base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))) == length
    except Exception:
        return False

def serialize(row):
    return {"id":row.id,"event":row.event,"title":row.title,"message":row.message,
            "bookingId":row.booking_id,"createdAt":row.created_at,"readAt":row.read_at}

def add_event(db, event, title, message, booking_id=None):
    row = AdminNotification(id=str(uuid.uuid4()), event=event, title=title,
                            message=message, booking_id=booking_id, created_at=utc_now())
    db.add(row)
    return row.id

def send_push(notification_id):
    public, private = config()
    if not public or not private:
        return
    with SessionLocal() as db:
        event = db.get(AdminNotification, notification_id)
        if not event:
            return
        subscriptions = db.query(PushSubscription).join(AdminSession, AdminSession.token_hash == PushSubscription.session_hash).filter(AdminSession.expires_at > utc_now()).limit(100).all()
        for sub in subscriptions:
            if not valid_endpoint(sub.endpoint):
                continue
            try:
                # No customer data in phone alerts. Open the authenticated dashboard for details.
                webpush(subscription_info={"endpoint":sub.endpoint,"keys":{"p256dh":sub.p256dh,"auth":sub.auth}},
                        data=json.dumps({"title":"Net N' Paddle","body":event.title,"tag":event.id,"url":"/admin"}),
                        vapid_private_key=private, vapid_claims={"sub":"https://netnpaddletagum.com"},
                        ttl=3600, timeout=8)
            except WebPushException as exc:
                if exc.response is not None and exc.response.status_code in (404,410):
                    db.delete(sub)
                else:
                    logger.warning("Web push delivery failed")
            except Exception:
                logger.warning("Web push delivery failed")
        db.commit()

@router.get("/")
def list_alerts(session=Depends(get_admin_session), db: Session=Depends(get_db)):
    rows = db.query(AdminNotification).order_by(AdminNotification.created_at.desc()).limit(60).all()
    count=db.query(AdminNotification).filter(AdminNotification.read_at.is_(None)).count()
    return {"notifications":[serialize(row) for row in rows],"unread":count}

@router.post("/read-all")
def read_all(session=Depends(get_admin_session), db: Session=Depends(get_db)):
    db.query(AdminNotification).filter(AdminNotification.read_at.is_(None)).update({"read_at":utc_now()})
    db.commit()
    return {"ok":True}

@router.get("/push-config")
def push_config(session=Depends(get_admin_session)):
    key, private=config()
    return {"enabled":bool(key and private),"publicKey":key}

class Keys(BaseModel):
    p256dh: str = Field(max_length=160)
    auth: str = Field(max_length=64)

class Subscription(BaseModel):
    endpoint: str = Field(max_length=2048)
    keys: Keys

class Endpoint(BaseModel):
    endpoint: str = Field(max_length=2048)

@router.post("/subscribe")
def subscribe(body: Subscription, session=Depends(get_admin_session), db: Session=Depends(get_db)):
    if not all(config()):
        raise HTTPException(status_code=503,detail="Push notifications are not configured")
    if not valid_endpoint(body.endpoint) or not valid_key(body.keys.p256dh,65) or not valid_key(body.keys.auth,16):
        raise HTTPException(status_code=422,detail="Invalid push subscription")
    digest=hashlib.sha256(body.endpoint.encode()).hexdigest()
    row=db.get(PushSubscription,digest)
    if row:
        row.session_hash=session
        row.p256dh=body.keys.p256dh
        row.auth=body.keys.auth
    else:
        if db.query(PushSubscription).filter_by(session_hash=session).count()>=10:
            raise HTTPException(status_code=409,detail="Device limit reached")
        db.add(PushSubscription(endpoint_hash=digest, endpoint=body.endpoint, p256dh=body.keys.p256dh, auth=body.keys.auth, session_hash=session))
    db.commit()
    return {"enabled":True}

@router.post("/unsubscribe")
def unsubscribe(body: Endpoint, session=Depends(get_admin_session), db: Session=Depends(get_db)):
    db.query(PushSubscription).filter_by(endpoint_hash=hashlib.sha256(body.endpoint.encode()).hexdigest(),session_hash=session).delete()
    db.commit()
    return {"enabled":False}

@router.post("/test")
def test_notification(background_tasks: BackgroundTasks, session=Depends(get_admin_session), db: Session=Depends(get_db)):
    # Test only records a generic message; subscribers receive no private booking information.
    event_id=add_event(db,"test","Test notification","Phone notifications are configured.")
    db.commit()
    background_tasks.add_task(send_push,event_id)
    return {"queued":True}
