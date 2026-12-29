import os, socket
assert os.getuid() == 65534
assert {name for _, name in socket.if_nameindex()} == {"lo"}
assert os.statvfs("/tmp").f_flag & os.ST_RDONLY
assert sum([1, 2, 3]) == 6
print("isolated smoke passed")
