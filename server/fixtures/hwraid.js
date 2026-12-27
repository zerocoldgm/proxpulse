/** Output di esempio dei tool RAID, usati dai test e dalla modalità demo. */

const pdRow = (slot, did, state, dg, size, intf, med, model) => ({
  'EID:Slt': slot,
  DID: did,
  State: state,
  DG: dg,
  Size: size,
  Intf: intf,
  Med: med,
  SED: 'N',
  PI: 'N',
  SeSz: '512B',
  Model: model.padEnd(16),
  Sp: 'U',
  Type: '-',
});

const DRIVES = [
  ['32:0', 0, 'Onln', 0, '446.625 GB', 'SATA', 'SSD', 'SSDSC2KB480G8R', 'PHYF9123001A480BGN', 0, 0, 0],
  ['32:1', 1, 'Onln', 0, '446.625 GB', 'SATA', 'SSD', 'SSDSC2KB480G8R', 'PHYF9123002B480BGN', 0, 0, 0],
  ['32:2', 2, 'Onln', 1, '1.818 TB', 'SAS', 'HDD', 'ST2000NM0045', 'ZC20A1B1', 0, 0, 0],
  ['32:3', 3, 'Onln', 1, '1.818 TB', 'SAS', 'HDD', 'ST2000NM0045', 'ZC20A1B2', 14, 1, 0],
  ['32:4', 4, 'Rbld', 1, '1.818 TB', 'SAS', 'HDD', 'ST2000NM0045', 'ZC20A1B9', 0, 0, 0],
  ['32:5', 5, 'Onln', 1, '1.818 TB', 'SAS', 'HDD', 'ST2000NM0045', 'ZC20A1B4', 0, 0, 0],
];

export const storcliCtrl = JSON.stringify(
  {
    Controllers: [
      {
        'Command Status': {
          'CLI Version': '007.1020.0000.0000 May 28, 2019',
          'Operating system': 'Linux 6.8.12-4-pve',
          Controller: 0,
          Status: 'Success',
          Description: 'None',
        },
        'Response Data': {
          Basics: {
            Controller: 0,
            Model: 'PERC H730P Mini',
            'Serial Number': '5BH04QQ',
            'PCI Address': '00:02:00:00',
          },
          Version: {
            'Firmware Package Build': '25.5.9.0001',
            'Firmware Version': '4.300.00-8366',
            'Driver Name': 'megaraid_sas',
          },
          Status: {
            'Controller Status': 'Optimal',
            'Memory Correctable Errors': 0,
            'Memory Uncorrectable Errors': 0,
            'BBU Status': 0,
          },
          'Virtual Drives': 2,
          'VD LIST': [
            {
              'DG/VD': '0/0',
              TYPE: 'RAID1',
              State: 'Optl',
              Access: 'RW',
              Consist: 'Yes',
              Cache: 'RWBD',
              Cac: '-',
              sCC: 'ON',
              Size: '446.625 GB',
              Name: 'system',
            },
            {
              'DG/VD': '1/1',
              TYPE: 'RAID10',
              State: 'Dgrd',
              Access: 'RW',
              Consist: 'Yes',
              Cache: 'RWBD',
              Cac: '-',
              sCC: 'ON',
              Size: '3.637 TB',
              Name: 'vmdata',
            },
          ],
          'Physical Drives': DRIVES.length,
          'PD LIST': DRIVES.map((d) => pdRow(...d.slice(0, 8))),
          BBU_Info: [
            {
              Model: 'BBU',
              State: 'Optimal',
              RetentionTime: '48 hours +',
              Temp: '31C',
              Mode: '-',
              MfgDate: '2019/05/21',
            },
          ],
        },
      },
    ],
  },
  null,
  2,
);

const pdDetails = {};
for (const [slot, did, state, dg, size, intf, med, model, sn, media, pred] of DRIVES) {
  const [e, s] = slot.split(':');
  const base = `Drive /c0/e${e}/s${s}`;
  pdDetails[base] = [pdRow(slot, did, state, dg, size, intf, med, model)];
  pdDetails[`${base} - Detailed Information`] = {
    [`${base} State`]: {
      'Shield Counter': 0,
      'Media Error Count': media,
      'Other Error Count': 0,
      'Drive Temperature': ' 29C (84.20 F)',
      'Predictive Failure Count': pred,
      'S.M.A.R.T alert flagged by drive': 'No',
    },
    [`${base} Device attributes`]: {
      SN: `${sn}    `,
      'Manufacturer Id': med === 'SSD' ? 'ATA     ' : 'SEAGATE ',
      'Model Number': model,
      'Firmware Revision': 'N004',
    },
  };
}

export const storcliPd = JSON.stringify(
  {
    Controllers: [
      {
        'Command Status': {
          Controller: 0,
          Status: 'Success',
          Description: 'Show Drive Information Succeeded.',
        },
        'Response Data': pdDetails,
      },
    ],
  },
  null,
  2,
);

export const ssacliStatus = `
Smart Array P440ar in Slot 0 (Embedded)
   Controller Status: OK
   Cache Status: OK
   Battery/Capacitor Status: OK
`;

export const ssacliConfig = `
Smart Array P440ar in Slot 0 (Embedded)   (sn: PDNLH0BRH8A0WH)

   Internal Drive Cage at Port 1I, Box 1, OK

   Port Name: 1I
   Port Name: 2I

   Array A (SAS, Unused Space: 0  MB)

      logicaldrive 1 (279.4 GB, RAID 1, OK)

      physicaldrive 1I:1:1 (port 1I:box 1:bay 1, SAS HDD, 300 GB, OK)
      physicaldrive 1I:1:2 (port 1I:box 1:bay 2, SAS HDD, 300 GB, OK)

   SEP (Vendor ID PMCSIERA, Model SRCv8x6G) 380  (WWID: 5001438039F6E0BF)
`;

export const ssacliConfigFailed = `
Smart Array P440ar in Slot 0 (Embedded)   (sn: PDNLH0BRH8A0WH)

   Array A (SAS, Unused Space: 0  MB)

      logicaldrive 1 (279.4 GB, RAID 1, Interim Recovery Mode)

      physicaldrive 1I:1:1 (port 1I:box 1:bay 1, SAS HDD, 300 GB, OK)
      physicaldrive 1I:1:2 (port 1I:box 1:bay 2, SAS HDD, 300 GB, Failed)

   Unassigned

      physicaldrive 2I:1:5 (port 2I:box 1:bay 5, SAS HDD, 300 GB, Predictive Failure)
`;

export const ssacliDetail = `
Smart Array P440ar in Slot 0 (Embedded)
   Controller Status: OK
   Serial Number: PDNLH0BRH8A0WH
   Firmware Version: 7.00
   Cache Status: OK
   Battery/Capacitor Status: OK

   Array: A
      Interface Type: SAS
      Unused Space: 0  MB

      Logical Drive: 1
         Size: 279.4 GB
         Fault Tolerance: 1
         Status: OK

      physicaldrive 1I:1:1
         Port: 1I
         Box: 1
         Bay: 1
         Status: OK
         Interface Type: Solid State SAS
         Size: 300 GB
         Model: HPE     MO0400JFFCF
         Serial Number: K4G0A1B2C3D4
         Current Temperature (C): 33
         Usage remaining: 94.00%

      physicaldrive 1I:1:2
         Port: 1I
         Box: 1
         Bay: 2
         Status: OK
         Interface Type: Solid State SAS
         Size: 300 GB
         Model: HPE     MO0400JFFCF
         Serial Number: K4G0A1B2C3D5
         Current Temperature (C): 35
         Usage remaining: 93.00%
`;

export const ssacliDetailWarn = `
Smart Array P440ar in Slot 0 (Embedded)
   Controller Status: OK
   Serial Number: PDNLH0BRH8A0WH
   Firmware Version: 7.00

   Array: A

      Logical Drive: 1
         Size: 960 GB
         Fault Tolerance: 1+0
         Status: Interim Recovery Mode

      physicaldrive 1I:1:1
         Status: OK
         Interface Type: Solid State SATA
         Size: 480 GB
         Model: VK000480GWSRR
         Serial Number: HPE-SSD-001
         Current Temperature (C): 67
         Usage remaining: 14.00%

      physicaldrive 1I:1:2
         Status: Failed
         Interface Type: Solid State SATA
         Size: 480 GB
         Model: VK000480GWSRR
         Serial Number: HPE-SSD-002
         Current Temperature (C): 41
         Usage remaining: 88.00%
`;

export const arcconfConfig = `Controllers found: 1
----------------------------------------------------------------------
Controller information
----------------------------------------------------------------------
   Controller Status                          : Optimal
   Controller Mode                            : RAID (Expose RAW)
   Controller Model                           : Adaptec ASR8405
   Controller Serial Number                   : 7A4512345
----------------------------------------------------------------------
Logical device information
----------------------------------------------------------------------
Logical Device number 0
   Logical Device name                        : data
   RAID level                                 : 1
   Status of Logical Device                   : Degraded
   Size                                       : 1906678 MB
----------------------------------------------------------------------
Physical Device information
----------------------------------------------------------------------
      Device #0
         Device is a Hard drive
         State                                : Online
         Reported Location                    : Enclosure 0, Slot 0(Connector 0:CN0)
         Vendor                               : ATA
         Model                                : ST2000NM0033
         Serial number                        : Z1X0AAAA
         Total Size                           : 1907729 MB
         S.M.A.R.T.                           : No
      Device #1
         Device is a Hard drive
         State                                : Failed
         Reported Location                    : Enclosure 0, Slot 1(Connector 0:CN0)
         Vendor                               : ATA
         Model                                : ST2000NM0033
         Serial number                        : Z1X0BBBB
         Total Size                           : 1907729 MB
         S.M.A.R.T.                           : Yes
      Device #2
         Device is an Enclosure services device
         Vendor                               : ADAPTEC
`;

export const mdstatOk = `Personalities : [raid1] [linear] [multipath] [raid0] [raid6] [raid5] [raid4] [raid10]
md0 : active raid1 sdd1[1] sde1[0]
      488253440 blocks super 1.2 [2/2] [UU]
      bitmap: 1/4 pages [4KB], 65536KB chunk

unused devices: <none>`;

export const mdstatDegraded = `Personalities : [raid1] [raid6] [raid5] [raid4]
md0 : active raid1 sdb1[1] sda1[0]
      976630464 blocks super 1.2 [2/2] [UU]

md1 : active raid5 sdc[0] sdd[1](F) sde[3]
      3906764800 blocks super 1.2 level 5, 512k chunk, algorithm 2 [3/2] [U_U]
      [==>..................]  recovery = 12.6% (246189184/1953382400) finish=150.2min speed=189340K/sec

unused devices: <none>`;

export function report({ host, sections }) {
  let out = `===PP:meta===\nagent_version=1\nhostname=${host}\nkernel=6.8.12-4-pve\n`;
  for (const [k, v] of Object.entries(sections)) out += `===PP:${k}===\n${v}\n`;
  return out;
}
