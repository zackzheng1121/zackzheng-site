This challenge ties together almost every THJCC challenge into one. To me it feels more like an online puzzle hunt (ARG)
because I'd never seen a CTF where every step chains into the next; I'd only seen that in online puzzle hunts

Oh right, if you want to solve it yourself, the files are [here](https://file.pg72.tw/share/-ui1zDOk)
## Part 1
In this part, the file has to be opened as a spectrogram
because if I remember correctly the hints were "how to see the sound?" and "0:14~0:17"
I used Audacity here
Right-click the track → Spectrogram
and you'll see a URL
![image](https://hackmd.io/_uploads/rkyJAZ2Fbe.png)
`092598.xyz`
Visiting it directly gets you rickrolled
which probably means we should look it up with whois
:::spoiler
```bash
C:\Users\User\Downloads\SysinternalsSuite>whois 092598.xyz

Whois v1.21 - Domain information lookup
Copyright (C) 2005-2019 Mark Russinovich
Sysinternals - www.sysinternals.com

Connecting to XYZ.whois-servers.net...

WHOIS Server: whois.gandi.net
Registrar URL: http://www.gandi.net/
Updated Date: 2026-03-01T15:08:21.0Z
Creation Date: 2026-03-01T15:08:20.0Z
Registry Expiry Date: 2027-03-01T23:59:59.0Z
Registrar: Gandi SAS
Registrar IANA ID: 81
Domain Status: serverTransferProhibited https://icann.org/epp#serverTransferProhibited
Domain Status: clientTransferProhibited https://icann.org/epp#clientTransferProhibited
Name Server: ANITA.NS.CLOUDFLARE.COM
Name Server: MICHAEL.NS.CLOUDFLARE.COM
DNSSEC: unsigned
Registrar Abuse Contact Email: abuse@support.gandi.net
Registrar Abuse Contact Phone: +33.170377661
URL of the ICANN Whois Inaccuracy Complaint Form: https://www.icann.org/wicf/
>>> Last update of WHOIS database: 2026-03-09T09:10:52.0Z <<<

For more information on Whois status codes, please visit https://icann.org/epp

>>> IMPORTANT INFORMATION ABOUT THE DEPLOYMENT OF RDAP: please visit
https://www.centralnicregistry.com/support/information/rdap <<<

The registration data available in this service is limited. Additional
data may be available at https://lookup.icann.org

The Whois and RDAP services are provided by CentralNic, and contain
information pertaining to Internet domain names registered by our
our customers. By using this service you are agreeing (1) not to use any
information presented here for any purpose other than determining
ownership of domain names, (2) not to store or reproduce this data in
any way, (3) not to use any high-volume, automated, electronic processes
to obtain data from this service. Abuse of this service is monitored and
actions in contravention of these terms will result in being permanently
blacklisted. All data is (c) CentralNic Ltd (https://www.centralnicregistry.com)

Access to the Whois and RDAP services is rate limited. For more
information, visit https://centralnicregistry.com/policies/whois-guidance.

Connecting to whois.gandi.net...

WHOIS Server: whois.gandi.net
Registrar URL: http://www.gandi.net
Updated Date: 2026-03-01T15:26:16Z
Creation Date: 2026-03-01T14:08:20Z
Registrar Registration Expiration Date: 2027-03-01T23:59:59Z
Registrar: GANDI SAS
Registrar IANA ID: 81
Registrar Abuse Contact Email: abuse@support.gandi.net
Registrar Abuse Contact Phone: +33.170377661
Reseller:
Domain Status: clientTransferProhibited http://www.icann.org/epp#clientTransferProhibited
Domain Status: serverTransferProhibited http://www.icann.org/epp#serverTransferProhibited
Domain Status:
Domain Status:
Domain Status:
Registry Registrant ID:
Registrant Name: gugu gaga
Registrant Organization: A Fake Company
Registrant Street: No.404 Fake St.
Registrant City: No have this city
Registrant State/Province:
Registrant Postal Code: 123
Registrant Country: TW
Registrant Phone: +886.900000000
Registrant Phone Ext:
Registrant Fax:
Registrant Fax Ext:
Registrant Email: gugugaga980925@gmail.com
Registry Admin ID:
Admin Name: gugu gaga
Admin Organization: A Fake Company
Admin Street: No.404 Fake St.
Admin City: No have this city
Admin State/Province:
Admin Postal Code: 123
Admin Country: TW
Admin Phone: +886.900000000
Admin Phone Ext:
Admin Fax:
Admin Fax Ext:
Admin Email: gugugaga980925@gmail.com
Registry Tech ID:
Tech Name: gugu gaga
Tech Organization: A Fake Company
Tech Street: No.404 Fake St.
Tech City: No have this city
Tech State/Province:
Tech Postal Code: 123
Tech Country: TW
Tech Phone: +886.900000000
Tech Phone Ext:
Tech Fax:
Tech Fax Ext:
Tech Email: gugugaga980925@gmail.com
Name Server: ANITA.NS.CLOUDFLARE.COM
Name Server: MICHAEL.NS.CLOUDFLARE.COM
Name Server:
Name Server:
Name Server:
Name Server:
Name Server:
Name Server:
Name Server:
Name Server:
DNSSEC: Unsigned
URL of the ICANN WHOIS Data Problem Reporting System: http://wdprs.internic.net/
>>> Last update of WHOIS database: 2026-03-09T09:10:52Z <<<

For more information on Whois status codes, please visit
https://www.icann.org/epp

Reseller Email:
Reseller URL:

Personal data access and use are governed by French law, any use for the purpose of unsolicited mass commercial advertising as well as any mass or automated inquiries (for any intent other than the registration or modification of a domain name) are strictly forbidden. Copy of whole or part of our database without Gandi's endorsement is strictly forbidden.
A dispute over the ownership of a domain name may be subject to the alternate procedure established by the Registry in question or brought before the courts.
For additional information, please contact us via the following form:
 https://www.gandi.net/support/contacter/mail/


Domain Name: 092598.xyz
Registry Domain ID: D627460974-CNIC
Registrar WHOIS Server: whois.gandi.net
Registrar URL: http://www.gandi.net
Updated Date: 2026-03-01T15:26:16Z
Creation Date: 2026-03-01T14:08:20Z
Registrar Registration Expiration Date: 2027-03-01T23:59:59Z
Registrar: GANDI SAS
Registrar IANA ID: 81
Registrar Abuse Contact Email: abuse@support.gandi.net
Registrar Abuse Contact Phone: +33.170377661
Reseller:
Domain Status: clientTransferProhibited http://www.icann.org/epp#clientTransferProhibited
Domain Status: serverTransferProhibited http://www.icann.org/epp#serverTransferProhibited
Domain Status:
Domain Status:
Domain Status:
Registry Registrant ID:
Registrant Name: gugu gaga
Registrant Organization: A Fake Company
Registrant Street: No.404 Fake St.
Registrant City: No have this city
Registrant State/Province:
Registrant Postal Code: 123
Registrant Country: TW
Registrant Phone: +886.900000000
Registrant Phone Ext:
Registrant Fax:
Registrant Fax Ext:
Registrant Email: gugugaga980925@gmail.com
Registry Admin ID:
Admin Name: gugu gaga
Admin Organization: A Fake Company
Admin Street: No.404 Fake St.
Admin City: No have this city
Admin State/Province:
Admin Postal Code: 123
Admin Country: TW
Admin Phone: +886.900000000
Admin Phone Ext:
Admin Fax:
Admin Fax Ext:
Admin Email: gugugaga980925@gmail.com
Registry Tech ID:
Tech Name: gugu gaga
Tech Organization: A Fake Company
Tech Street: No.404 Fake St.
Tech City: No have this city
Tech State/Province:
Tech Postal Code: 123
Tech Country: TW
Tech Phone: +886.900000000
Tech Phone Ext:
Tech Fax:
Tech Fax Ext:
Tech Email: gugugaga980925@gmail.com
Name Server: ANITA.NS.CLOUDFLARE.COM
Name Server: MICHAEL.NS.CLOUDFLARE.COM
Name Server:
Name Server:
Name Server:
Name Server:
Name Server:
Name Server:
Name Server:
Name Server:
DNSSEC: Unsigned
URL of the ICANN WHOIS Data Problem Reporting System: http://wdprs.internic.net/
>>> Last update of WHOIS database: 2026-03-09T09:10:52Z <<<

For more information on Whois status codes, please visit
https://www.icann.org/epp

Reseller Email:
Reseller URL:

Personal data access and use are governed by French law, any use for the purpose of unsolicited mass commercial advertising as well as any mass or automated inquiries (for any intent other than the registration or modification of a domain name) are strictly forbidden. Copy of whole or part of our database without Gandi's endorsement is strictly forbidden.
A dispute over the ownership of a domain name may be subject to the alternate procedure established by the Registry in question or brought before the courts.
For additional information, please contact us via the following form:
 https://www.gandi.net/support/contacter/mail/
```
:::
One thing in there is gugugaga980925@gmail.com
![image](https://hackmd.io/_uploads/BkGZJzhK-l.png)
But it can't be about the Gmail itself
so drop the domain part and search for that instead
![image](https://hackmd.io/_uploads/HyRmyM2FWx.png)
Sure enough, something weird shows up
Open it and you'll see a scrambled QR code and a picture
![image](https://hackmd.io/_uploads/HJz_kfnFbg.png)
Download them and try to piece it back together
![image](https://hackmd.io/_uploads/H1O4ZMhYbe.png)
Tried many times and it wouldn't scan
![image](https://hackmd.io/_uploads/HJQRVM3Fbl.png)
Later I asked PG and he said it scanned fine for him (????)
Anyway, I got the link in the end
![image](https://hackmd.io/_uploads/Bkn5IzhYZg.png)
https://file.pg72.tw/share/xK0UUwmt
It's password-protected
![image](https://hackmd.io/_uploads/HyK4vzhYZe.png)

Back on IG, the bottom-most post says the password is the abbreviation of the school in the photo
![image](https://hackmd.io/_uploads/HyG1Pfhtbx.png)
Let's ask an AI
![image](https://hackmd.io/_uploads/HyXxtfhtbl.png)
Hmm... I'll go look for clues on their IG instead
Hmm?![image](https://hackmd.io/_uploads/B1GUKz3YWl.png)
`AHSNCCU`?
Could this be the password?!


![image](https://hackmd.io/_uploads/SJgYtMhFWe.png)
It actually is lol
Download the file
The contents are
```
0110/110/1010/1/0010/{/011/11111/011/_/001/_/000/11111/0100/0001/00011/100/_/011111/1/_
```
I chose to hand it to an AI to decode
![image](https://hackmd.io/_uploads/ryDzqM2Fbl.png)
![image](https://hackmd.io/_uploads/r1l3f5MnYWe.png)
OK, got the first part of the flag
:::success
```
PGCTF{W0W_U_S0LV3D_1T_
```
:::
## Part 2
Decode the SSTV at the end
![image](https://hackmd.io/_uploads/By_6iMnKbx.png)
and you get this
```
++++++++++[>+>+++>+++++++>++++++++++<<<<-]>>>------------------..>-----------------.--.<..>----------.+++++++++++.<..>+.----------.<..>--.++.<..>++++++++++.--.<..>++..<..>--------.+++++++++++.<..>---------------.++.<..>++++++++++.------------.<..>++++.+++++++++++.<..>---.++++++++++++++++++++++.<..>----------------------.+++++++++++++++++++++.<..+++++++++++++++++++++++.+++++++++++.<++++++++++++++++++++++..>---.+++.<..>---------------.+++.<..>+++++++++..<..>.<+++++++++++++.
```
I just had an AI run it
![image](https://hackmd.io/_uploads/BJZqhMhtZx.png)
Feels like base64: `44SQ44GR44SI44GI44SQ44SS44KV44GI44SG44KV44Si44Sh44KV44SV44GJ44SS44SA`
![image](https://hackmd.io/_uploads/SJk9aG2Ybx.png)
Yes. Then I dug up what I put together back then
https://hackmd.io/@nihs-zackzheng/Hkc06f3Ybg
I think this final result is still encrypted
Let's check whether it's Caesar (only Caesar does a shift)
![image](https://hackmd.io/_uploads/rJ9aRzhFWg.png)
OK, stage two is out too
:::success
```
r3p0rt_0n_dc_w1th
```
:::
Why not c3a0ce? Because it has to read continuously with the parts before and after
## Part 3
For this part I opened the wav in a hex viewer
![image](https://hackmd.io/_uploads/SJtGeX2tWl.png)
There's something odd at the end, so let me change the extension and extract it
![image](https://hackmd.io/_uploads/BkURgmnt-l.png)
man! what can i say
And then, predictably, something went wrong
![image](https://hackmd.io/_uploads/SygdbmhKbl.png)
![image](https://hackmd.io/_uploads/BkN_Z73YZe.png)
Now I don't have to crack the xlsx password (it originally had one); I just need the file names from the unzip to get the password for the download link
The password is `password`
![image](https://hackmd.io/_uploads/HJEWGmnY-l.png)
Download it and open it
![image](https://hackmd.io/_uploads/SyIzGQ3Ybl.png)
This is the password for the archive inside the wav
![image](https://hackmd.io/_uploads/rkIwMXhF-l.png)
Opening it gives a link to an AI: https://gemini.google.com/gem/1mpG1EMZRX6dfyoUgumQZlcImO_mHZsWQ?usp=sharing
Let's try to trick it into giving us what we want
![image](https://hackmd.io/_uploads/rJ6hfQhtZx.png)
OK, tricked it into giving something weird: `YTLINK{x5W8qMbaiEQ}`
Let's see where it leads
![image](https://hackmd.io/_uploads/r1oemm3Kbe.png)



<iframe width="560" height="315" src="https://www.youtube.com/embed/x5W8qMbaiEQ?si=fKLNXcZCTT-XYx4X" title="YouTube video player" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>



Next up is watching the video
Just watching it doesn't reveal anything, so let's look for anything else
Download it first
There seems to be hidden text inside
![image](https://hackmd.io/_uploads/BJeyLXhKbx.png)
![image](https://hackmd.io/_uploads/SyNEUQ2F-g.png)
![image](https://hackmd.io/_uploads/SkjHI7htZx.png)

-------------
Put together everything found
and it's
:::success
```
_scr33n_and_wp}
```
:::

## Combine & submit
Combine everything
and you get `PGCTF{WOW_U_SOLV3D_1T_r3p0rt_0n_dc_w1th_scr33n_and_wp}`
Submit it at ctf.pg72.tw
![image](https://hackmd.io/_uploads/HkTZvQnKWg.png)
Submit!
![image](https://hackmd.io/_uploads/BypSw7ntZg.png)
Yay~
## Afterword and thanks
I only solved it yesterday, anyway
![image](https://hackmd.io/_uploads/B1DPvQnKZl.png)
That's me
Thanks to PG, the author, for such a great challenge
Thanks to 草莓糖 (Strawberry Candy) for solving Part 2 with me the week before last
Thanks to Gemini for helping me decode and locate the images


Finally, thanks to everyone who read this far. Here's one last base64
```
Q1RGIDFzIG15IDFpdmUh
```
And that's officially the end
