// Local regression suite: no server, network, subprocess or native host is
// needed. Node's permission flags also restrict all filesystem writes to root.
import net from "node:net"
import http from "node:http"
import https from "node:https"
import dgram from "node:dgram"

const blocked = () => { throw Error("Network/server access is forbidden in this local test suite") }
globalThis.fetch = blocked
net.Socket.prototype.connect = blocked
net.Server.prototype.listen = blocked
net.connect = blocked
net.createConnection = blocked
http.request = blocked
http.get = blocked
https.request = blocked
https.get = blocked
dgram.Socket.prototype.bind = blocked
dgram.Socket.prototype.connect = blocked
dgram.Socket.prototype.send = blocked
